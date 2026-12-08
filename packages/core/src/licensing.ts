import type { LicenseFeature, LicensePayload, LicenseStatus } from "./types.js";

/**
 * Bohan VOF Ed25519 Public Verification Key (SPKI DER base64).
 * The corresponding private signing key is held exclusively offline by Bohan VOF.
 */
export const BOHAN_ED25519_PUBLIC_KEY_SPKI_B64 =
  "MCowBQYDK2VwAyEA5LpP35/WEB6q5x3Gtkqum5YXqsKsiUpCa+qUFjtmGi8=";

export const BOHAN_LICENSING_CONTACT = {
  company: "Bohan VOF",
  owner: "Rien Scheerlinck",
  email: "djrien@me.com",
  linkedin: "https://www.linkedin.com/in/rienscheerlinck",
  github: "https://github.com/djrien-ai/taktsheet"
} as const;

export const COMMERCIAL_FEATURE_LABELS: Record<LicenseFeature, { title: string; description: string }> = {
  WHITE_LABEL: {
    title: "Full White-Label & Attribution Removal",
    description: "Remove AGPLv3 footer attribution and ship under your own corporate identity."
  },
  SSO_ENTRA: {
    title: "Microsoft Entra ID / SAML 2.0 SSO",
    description: "Enterprise Single Sign-On, group-to-role mapping, and SCIM provisioning."
  },
  M365_ZERO_DB: {
    title: "Microsoft 365 / SharePoint Zero-DB Adapter",
    description: "Store timesheets directly inside your own M365 tenant with zero standalone DB server."
  },
  ERP_CONNECTORS: {
    title: "Native ERP Net-Delta Connectors",
    description: "Automated Net-Delta posting connectors for SAP, Odoo, Exact Online, and Jira."
  },
  PRIORITY_SLA: {
    title: "Commercial SLA & Architecture Support",
    description: "Direct priority engineering support and upgrade assistance from Bohan VOF."
  }
};

function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const full = normalized + pad;
  if (typeof globalThis.atob === "function") {
    const bin = globalThis.atob(full);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(full, "base64"));
}

function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function utf8ToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function getCommunityLicenseStatus(activeSeats = 0): LicenseStatus {
  return {
    state: "COMMUNITY_AGPL",
    licenseType: "GNU AGPLv3 (Community Edition)",
    rawKeyPreview: null,
    payload: null,
    activeSeats,
    maxSeats: null,
    unlockedFeatures: [],
    message:
      "Running TaktSheet Community Edition under GNU AGPLv3. Free for open-source and internal self-hosting; commercial licensing available from Bohan VOF."
  };
}

/**
 * Cryptographically verifies an offline Ed25519-signed Bohan VOF license key.
 * Format: TAKTSHEET-V1.<base64url-json-payload>.<base64url-ed25519-signature>
 */
export async function verifyLicenseKey(
  rawKey: string | null | undefined,
  activeSeats = 0,
  nowIsoDate = new Date().toISOString().slice(0, 10),
  publicKeySpkiB64 = BOHAN_ED25519_PUBLIC_KEY_SPKI_B64
): Promise<LicenseStatus> {
  const trimmed = (rawKey ?? "").trim();
  if (!trimmed) {
    return getCommunityLicenseStatus(activeSeats);
  }

  const preview = trimmed.length > 24 ? `${trimmed.slice(0, 18)}...${trimmed.slice(-6)}` : trimmed;
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== "TAKTSHEET-V1") {
    return {
      state: "INVALID_SIGNATURE",
      licenseType: "Invalid License Format",
      rawKeyPreview: preview,
      payload: null,
      activeSeats,
      maxSeats: null,
      unlockedFeatures: [],
      message: "Invalid license key format. Expected a Bohan VOF signed key starting with TAKTSHEET-V1."
    };
  }

  const [, payloadB64Url, sigB64Url] = parts;

  try {
    const spkiBytes = base64ToBytes(publicKeySpkiB64);
    const pubKey = await globalThis.crypto.subtle.importKey(
      "spki",
      toArrayBuffer(spkiBytes),
      { name: "Ed25519" },
      false,
      ["verify"]
    );

    const sigBytes = base64ToBytes(sigB64Url);
    const msgBytes = utf8ToBytes(payloadB64Url);
    const valid = await globalThis.crypto.subtle.verify(
      { name: "Ed25519" },
      pubKey,
      toArrayBuffer(sigBytes),
      toArrayBuffer(msgBytes)
    );

    if (!valid) {
      return {
        state: "INVALID_SIGNATURE",
        licenseType: "Invalid Cryptographic Signature",
        rawKeyPreview: preview,
        payload: null,
        activeSeats,
        maxSeats: null,
        unlockedFeatures: [],
        message: "Cryptographic Ed25519 signature verification failed. This license key was altered or not issued by Bohan VOF."
      };
    }

    const parsed = JSON.parse(bytesToUtf8(base64ToBytes(payloadB64Url))) as LicensePayload;
    const features = Array.isArray(parsed.features) ? parsed.features : [];
    const payload: LicensePayload = { ...parsed, features };
    const isExpired = Boolean(payload.expiresAt && nowIsoDate > payload.expiresAt);
    const overSeats = Boolean(payload.maxSeats > 0 && activeSeats > payload.maxSeats);

    if (isExpired) {
      return {
        state: "EXPIRED",
        licenseType: `${payload.tier} (Expired)`,
        rawKeyPreview: preview,
        payload,
        activeSeats,
        maxSeats: payload.maxSeats,
        unlockedFeatures: [],
        message: `Commercial license ${payload.licenseId} for ${payload.customer} expired on ${payload.expiresAt}. Contact Bohan VOF to renew.`
      };
    }

    if (overSeats) {
      return {
        state: "SEAT_LIMIT_EXCEEDED",
        licenseType: `${payload.tier} (Seat Limit Exceeded)`,
        rawKeyPreview: preview,
        payload,
        activeSeats,
        maxSeats: payload.maxSeats,
        unlockedFeatures: payload.features,
        message: `Active users (${activeSeats}) exceed licensed seats (${payload.maxSeats}) for ${payload.customer}. Contact Bohan VOF to expand seats.`
      };
    }

    return {
      state: "VALID_COMMERCIAL",
      licenseType:
        payload.tier === "COMMERCIAL_ENTERPRISE"
          ? "Bohan VOF Commercial Enterprise"
          : "Bohan VOF Commercial Pro",
      rawKeyPreview: preview,
      payload,
      activeSeats,
      maxSeats: payload.maxSeats,
      unlockedFeatures: payload.features,
      message: `Verified Bohan VOF commercial license for ${payload.customer} (valid until ${payload.expiresAt}).`
    };
  } catch (err) {
    return {
      state: "INVALID_SIGNATURE",
      licenseType: "Verification Error",
      rawKeyPreview: preview,
      payload: null,
      activeSeats,
      maxSeats: null,
      unlockedFeatures: [],
      message: err instanceof Error ? `License check failed: ${err.message}` : "License verification failed."
    };
  }
}

import { rootCertificates } from "node:tls";

// Public Supabase Root 2021 CA, valid through 2031-04-26.
// Official source: https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt
// SHA-256 (DER): 807025AD50D4ED219D2C9C7D299C004F824EB00CF7F65AFEF607D07B72E6CAFA
// Embed the public certificate so both Next.js bundles and standalone Node probes
// use the same trust without depending on an unbundled runtime file.
export const SUPABASE_ROOT_CA = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----
`;

const IDENTITY_OPTIONS = new Set([
  "host",
  "hostaddr",
  "port",
  "database",
  "dbname",
  "user",
  "username",
  "password",
  "options",
]);

/**
 * Add Supabase's public CA only when a canonical Supabase URL explicitly requests
 * verify-full. Environment/project authorization remains in connection-policy.ts.
 * Returning {} elsewhere preserves postgres.js URL/environment SSL semantics;
 * even { ssl: undefined } would override them. Never override the driver's SNI
 * hostname or Node's default certificate/hostname verifier.
 *
 * @param {string | null | undefined} connectionString
 * @returns {{ ssl?: import("node:tls").ConnectionOptions }}
 */
export function postgresTlsOptions(connectionString) {
  if (!connectionString) {
    return {};
  }
  try {
    const authority = /^[a-z]+:\/\/([^/?#]*)/i.exec(connectionString)?.[1];
    if (!authority || (authority.match(/@/g)?.length ?? 0) > 1) {
      return {};
    }
    const rawHost = authority.slice(authority.indexOf("@") + 1);
    if (/[%,\s]/.test(rawHost)) {
      return {};
    }

    const url = new URL(connectionString);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      return {};
    }
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (
      !/^db\.[a-z0-9]{20}\.supabase\.co$/.test(hostname) &&
      !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(hostname)
    ) {
      return {};
    }

    // postgres.js uses the last occurrence of a query parameter, not .get().
    const query = Object.fromEntries(url.searchParams);
    if (
      query.sslmode !== "verify-full" ||
      Object.keys(query).some((key) => IDENTITY_OPTIONS.has(key.toLowerCase()))
    ) {
      return {};
    }

    return {
      ssl: {
        ca: [...rootCertificates, SUPABASE_ROOT_CA],
        rejectUnauthorized: true,
      },
    };
  } catch {
    return {};
  }
}

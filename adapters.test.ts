// The signatures exchanges ask for, which a stubbed network would take wrong.

import { expect, test } from "nsh/test";
import { krakenSign } from "./src/adapters/kraken";
import { es256Jwt, fromBase64, hmac, pemSign, toHex, utf8 } from "./src/adapters/signing";

test("signs as Kraken's documentation does", async () => {
  const nonce = "1616492376594";
  const signature = await krakenSign(
    "kQH5HW/8p1uGOVjbgWA7FunAmGO8lsSUXNsu3eow76sz84Q18fWxnyRzBHCd3pd5nE9qa99HAZtuZuj6F1huXg==",
    "/0/private/AddOrder",
    nonce,
    `nonce=${nonce}&ordertype=limit&pair=XBTUSD&price=37500&type=buy&volume=1.25`,
  );
  expect(signature).toBe("4/dpxb3iT4tp/ZCVEwSnEsLxx0bqyhLpdfOpc6fn7OR8+UClSV5n9E6aSS8MPtnRfp32bAb0nmbRn6H8ndwLUQ==");
});

test("signs as Binance's documentation does", async () => {
  const query =
    "symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559";
  const secret = "NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j";
  expect(toHex(await hmac("SHA-256", utf8(secret), utf8(query)))).toBe(
    "c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71",
  );
});

test("signs a JWT with a key as Coinbase gives it, line breaks escaped or not", async () => {
  // RFC 9500's P-256 key, which is for tests.
  const pem = [
    "-----BEGIN EC PRIVATE KEY-----",
    "MHcCAQEEIObLW92AqkWunJXowVR2Z5/+yVPBaFHnEedDk5WJxk/BoAoGCCqGSM49",
    "AwEHoUQDQgAEQiVI+I+3gv+17KN0RFLHKh5Vj71vc75eSOkyMsxFxbFsTNEMTLjV",
    "uKFxOelIgsiZJXKZNCX0FBmrfpCkKklCcg==",
    "-----END EC PRIVATE KEY-----",
  ];
  const point = fromBase64("BEIlSPiPt4L/teyjdERSxyoeVY+9b3O+XkjpMjLMRcWxbEzRDEy41bihcTnpSILImSVymTQl9BQZq36QpCpJQnI=");
  const key = await crypto.subtle.importKey("raw", point, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  for (const text of [pem.join("\n"), pem.join("\\n")]) {
    const [header, payload, signature] = (await es256Jwt(text, { kid: "k" }, { iss: "cdp" })).split(".");
    const bytes = fromBase64(`${signature.replace(/-/g, "+").replace(/_/g, "/")}==`);
    expect(bytes.length).toBe(64);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes, utf8(`${header}.${payload}`))).toBe(true);
  }
});

// Made for this test, and of no account.
const RSA_PEM = [
  "-----BEGIN RSA PRIVATE KEY-----",
  "MIIEpAIBAAKCAQEAznnJQOgl4CAzs8ILotvAlr2Z0zDrg+dwfUjYk3sT5/xGUpr/",
  "IKpEDqyu3Inz2m3VnTpIzL8cpR3DlxD97Rk9GNEN807pFK9aU1cZKXeP7fZtcS/c",
  "Hr/69iXXWY8nRDOeVPmnazzD0b0OLua6/egntTR1O3GdF6aWebefULkNhY0+LirB",
  "0bF2hQTaiUZ1Wx7KPLFwRjs3mu1/HBBJxdCxFN5sbRPwpu0kgq2xX/8Q6ZM2dDS+",
  "QYBM90WJEIgK1NoE+JpHIIpVGTsi8xBbljdymIgWVEcRtZdr+1RndQl3xBCGewek",
  "15qEsPkTmYzITI460DxM9PMH4nixW40GqpSsyQIDAQABAoIBABM9TGhAqYTWo1Kw",
  "9mocvXeeX7bK5Gs0VepKrymg6pQvkPLyD+tgijpu01VoAmG8Yc8GhxGTDk2Bdj/9",
  "nJerBiMpmbnuBLCBfXJuF4Fia3YyQ/Trz4BLBczJbmVhPjiv8aU75SKMNTf2PJvY",
  "spxltUuAgZsCJW/2fSeG2XDJaY3j1jaxC1t1IvQgz3RooSF1pQ8jtZT8Jc9T+8St",
  "2AytHicnCIEsASWQV8GzSkt/gf+EMjoTbuSrJf1pMSTVVdoM7PLp0wijfEr6QG+u",
  "l2xIBwLD9eMbxqfTdENI+d/6ZZ066rr69MMrqriUILOYG8wSHBDQk7Fp/r5W150Q",
  "8YCduUECgYEA9CYrMGORP4uBWdp2JOuiAYFh9Q5Egrr/v5BHSvWc5yYoiSKt0+xn",
  "71AppCd4tfanyJX1Zj2koqUxHR/6WQFERbcj+aLJqlf5RTqK/XTaRe/mhaEAAlUR",
  "qqnSo8fZZfjEOn42vXTriEM4mEj/MFLLYPghFWFppzPULfhXMrzZfWECgYEA2H97",
  "mWp//JFfDI2RJfn4yP4EJpqP9OuXYyVOEuyIpMot3oDHwOCQXcOviMKGphyndx8K",
  "MzGflgymuRgIhn7h/ZlGWPVHTyDFoykA/OEcpWOOqbwQSjgYgXkyJmboFmvKZXVy",
  "JGKtD+689YaIvELVQksGulvzxCAWVzpQacsIQGkCgYEA7Kk+/jXVqtootZedJCbA",
  "sGLhOHDvGiX4GJHbeZ7hy/JiIqRaCW5ERWbYJoYYbZI9i6NI8CVavEoSdJ/1xWcD",
  "7ewb1DTm9Nc4CtI3vn4Rwu9L7kZlQt2BNYROaXIkmsLsO6Lynu2CDmDSsFM6AnaP",
  "LFz5fMcjae9EgpcSt1z2GaECgYAzajMkQBKdHLkB9izeY/sdYJYDxPkjJUASn61m",
  "+R2KZSl3igXmXG5slih9xhTMJknvFEQL3GEV9XMyye5cYo2w+FGolreUpyfIk9hU",
  "NfHjpT0gOjV0KtZHCU1LqWy8xmSOq9GrqnOHMR9W/9hBPW4ADGlQoL3HegdUN9kZ",
  "Bsqy4QKBgQCP9NNcjNV1CurofMrV0q+0O2zXesO1hw/V3RHHZpKaNXfDMtx8f2Ap",
  "JV9A6hc8vnkTKcT/u1oo+5doRHes5W2rGQp9bcI2sDZG7RV5jf1OFbW1l+mVS1vY",
  "inJoV/zaUkAoVa3kf+5aDlHOWEqO5svNsvWg+/mMv9BoQdCbdnv6nQ==",
  "-----END RSA PRIVATE KEY-----",
];
const RSA_PUBLIC =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAznnJQOgl4CAzs8ILotvAlr2Z0zDrg+dwfUjYk3sT5/xGUpr/IKpEDqyu3Inz2m3VnTpIzL8cpR3DlxD97Rk9GNEN807pFK9aU1cZKXeP7fZtcS/cHr/69iXXWY8nRDOeVPmnazzD0b0OLua6/egntTR1O3GdF6aWebefULkNhY0+LirB0bF2hQTaiUZ1Wx7KPLFwRjs3mu1/HBBJxdCxFN5sbRPwpu0kgq2xX/8Q6ZM2dDS+QYBM90WJEIgK1NoE+JpHIIpVGTsi8xBbljdymIgWVEcRtZdr+1RndQl3xBCGewek15qEsPkTmYzITI460DxM9PMH4nixW40GqpSsyQIDAQAB";
const ED25519_PEM = [
  "-----BEGIN PRIVATE KEY-----",
  "MC4CAQAwBQYDK2VwBCIEIFLn0PydvhLNosvj9CG45MxES2AFh3lE6McH1pzzgMo6",
  "-----END PRIVATE KEY-----",
];
const ED25519_PUBLIC = "d+oy/fy/4nnraTMXOHBiKarPSrxWEY6CgJGWPNLCQI8=";

test("signs with an RSA or an Ed25519 key as Kalshi gives them, line breaks lost or not", async () => {
  const message = utf8("1700000000000GET/trade-api/v2/portfolio/balance");
  const pss = { name: "RSA-PSS", hash: "SHA-256" };
  const rsa = await crypto.subtle.importKey("spki", fromBase64(RSA_PUBLIC), pss, false, ["verify"]);
  const ed = await crypto.subtle.importKey("raw", fromBase64(ED25519_PUBLIC), { name: "Ed25519" }, false, ["verify"]);
  for (const join of ["\n", " ", "\\n"]) {
    const signed = async (pem: string[]) => fromBase64(await pemSign(pem.join(join), new TextDecoder().decode(message)));
    expect(await crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, rsa, await signed(RSA_PEM), message)).toBe(true);
    expect(await crypto.subtle.verify({ name: "Ed25519" }, ed, await signed(ED25519_PEM), message)).toBe(true);
  }
});

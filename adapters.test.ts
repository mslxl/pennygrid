// The signatures exchanges ask for, which a stubbed network would take wrong.

import { expect, test } from "nsh/test";
import { krakenSign } from "./src/adapters/kraken";
import { es256Jwt, fromBase64, hmac, toHex, utf8 } from "./src/adapters/signing";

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

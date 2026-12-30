import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";

// A software passkey for tests: it makes real WebAuthn answers (ES256, attestation "none"), so
// the server's checks run for real. Each option breaks one thing an attacker or a fault could.

type Tamper = { origin?: string; rpId?: string; userVerified?: boolean; counter?: number; challenge?: string };

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest();
const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]));
const bytes = (b: Buffer) => Buffer.concat([head(2, b.length), b]);
const text = (s: string) => Buffer.concat([head(3, s.length), Buffer.from(s)]);

export class SoftPasskey {
  readonly id = randomBytes(32);
  private readonly privateKey: KeyObject;
  private readonly cosePublicKey: Buffer;
  counter = 0;
  private readonly rpId: string;
  private readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
    this.rpId = new URL(origin).hostname;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: "jwk" });
    // {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}
    this.cosePublicKey = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
      bytes(Buffer.from(jwk.x!, "base64url")),
      Buffer.from([0x22]),
      bytes(Buffer.from(jwk.y!, "base64url")),
    ]);
  }

  private clientData(type: string, challenge: string, t: Tamper): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge: t.challenge ?? challenge, origin: t.origin ?? this.origin, crossOrigin: false }));
  }

  private authData(t: Tamper, attested: boolean): Buffer {
    const flags = 0x01 | (t.userVerified === false ? 0 : 0x04) | (attested ? 0x40 : 0);
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(t.counter ?? this.counter);
    const base = Buffer.concat([sha256(t.rpId ?? this.rpId), Buffer.from([flags]), counter]);
    return attested ? Buffer.concat([base, Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cosePublicKey]) : base;
  }

  register(challenge: string, t: Tamper = {}): RegistrationResponseJSON {
    const attestationObject = Buffer.concat([head(5, 3), text("fmt"), text("none"), text("attStmt"), head(5, 0), text("authData"), bytes(this.authData(t, true))]);
    const id = this.id.toString("base64url");
    return {
      id,
      rawId: id,
      type: "public-key",
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
      response: {
        attestationObject: attestationObject.toString("base64url"),
        clientDataJSON: this.clientData("webauthn.create", challenge, t).toString("base64url"),
        transports: ["internal"],
      },
    };
  }

  signIn(challenge: string, t: Tamper = {}): AuthenticationResponseJSON {
    if (t.counter === undefined) this.counter += 1;
    const clientData = this.clientData("webauthn.get", challenge, t);
    const authData = this.authData(t, false);
    const id = this.id.toString("base64url");
    return {
      id,
      rawId: id,
      type: "public-key",
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
      response: {
        authenticatorData: authData.toString("base64url"),
        clientDataJSON: clientData.toString("base64url"),
        signature: createSign("SHA256").update(Buffer.concat([authData, sha256(clientData)])).sign(this.privateKey).toString("base64url"),
      },
    };
  }
}

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const magic = Buffer.from('ULTRAVIL-SEALED-1\n');
const saltSize = 16;
const nonceSize = 12;
const tagSize = 16;

export const isSealedState = (data: Uint8Array): boolean => Buffer.from(data.buffer, data.byteOffset, data.byteLength).subarray(0, magic.length).equals(magic);

export class StateCipher {
  private readonly key: Buffer;

  constructor(passphrase: string, private readonly purpose: string, private readonly salt: Buffer = randomBytes(saltSize)) {
    if (passphrase.length < 12) throw new Error('ULTRAVIL_STATE_PASSWORD deve ter pelo menos 12 caracteres');
    this.key = scryptSync(passphrase, Buffer.concat([magic, Buffer.from(purpose), salt]), 32);
  }

  static forFile(passphrase: string, purpose: string, data: Buffer): StateCipher {
    if (!isSealedState(data) || data.length < magic.length + saltSize + nonceSize + tagSize) throw new Error('envelope criptografado inválido');
    return new StateCipher(passphrase, purpose, data.subarray(magic.length, magic.length + saltSize));
  }

  seal(data: Uint8Array): Buffer {
    const nonce = randomBytes(nonceSize);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(this.purpose));
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([magic, this.salt, nonce, cipher.getAuthTag(), encrypted]);
  }

  open(data: Buffer): Buffer {
    const offset = magic.length + saltSize;
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(offset, offset + nonceSize));
      decipher.setAAD(Buffer.from(this.purpose));
      decipher.setAuthTag(data.subarray(offset + nonceSize, offset + nonceSize + tagSize));
      return Buffer.concat([decipher.update(data.subarray(offset + nonceSize + tagSize)), decipher.final()]);
    } catch {
      throw new Error('senha de estado incorreta ou conteúdo criptografado corrompido');
    }
  }
}

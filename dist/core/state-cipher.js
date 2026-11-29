"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StateCipher = exports.isSealedState = void 0;
const node_crypto_1 = require("node:crypto");
const magic = Buffer.from('ULTRAVIL-SEALED-1\n');
const saltSize = 16;
const nonceSize = 12;
const tagSize = 16;
const isSealedState = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength).subarray(0, magic.length).equals(magic);
exports.isSealedState = isSealedState;
class StateCipher {
    purpose;
    salt;
    key;
    constructor(passphrase, purpose, salt = (0, node_crypto_1.randomBytes)(saltSize)) {
        this.purpose = purpose;
        this.salt = salt;
        if (passphrase.length < 12)
            throw new Error('ULTRAVIL_STATE_PASSWORD deve ter pelo menos 12 caracteres');
        this.key = (0, node_crypto_1.scryptSync)(passphrase, Buffer.concat([magic, Buffer.from(purpose), salt]), 32);
    }
    static forFile(passphrase, purpose, data) {
        if (!(0, exports.isSealedState)(data) || data.length < magic.length + saltSize + nonceSize + tagSize)
            throw new Error('envelope criptografado inválido');
        return new StateCipher(passphrase, purpose, data.subarray(magic.length, magic.length + saltSize));
    }
    seal(data) {
        const nonce = (0, node_crypto_1.randomBytes)(nonceSize);
        const cipher = (0, node_crypto_1.createCipheriv)('aes-256-gcm', this.key, nonce);
        cipher.setAAD(Buffer.from(this.purpose));
        const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
        return Buffer.concat([magic, this.salt, nonce, cipher.getAuthTag(), encrypted]);
    }
    open(data) {
        const offset = magic.length + saltSize;
        try {
            const decipher = (0, node_crypto_1.createDecipheriv)('aes-256-gcm', this.key, data.subarray(offset, offset + nonceSize));
            decipher.setAAD(Buffer.from(this.purpose));
            decipher.setAuthTag(data.subarray(offset + nonceSize, offset + nonceSize + tagSize));
            return Buffer.concat([decipher.update(data.subarray(offset + nonceSize + tagSize)), decipher.final()]);
        }
        catch {
            throw new Error('senha de estado incorreta ou conteúdo criptografado corrompido');
        }
    }
}
exports.StateCipher = StateCipher;

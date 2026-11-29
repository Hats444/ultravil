"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Vault = void 0;
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const util_1 = require("./util");
const VERIFY_TEXT = 'ultravil-vault-v1';
const enc = (key, plaintext) => {
    const nonce = node_crypto_1.default.randomBytes(12);
    const cipher = node_crypto_1.default.createCipheriv('aes-256-gcm', key, nonce);
    const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return { nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
};
const dec = (key, value) => {
    const decipher = node_crypto_1.default.createDecipheriv('aes-256-gcm', key, Buffer.from(value.nonce, 'base64'));
    decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8');
};
class Vault {
    key;
    data;
    file;
    constructor(home) {
        this.file = node_path_1.default.join(home, 'vault.json');
    }
    exists() {
        return node_fs_1.default.existsSync(this.file);
    }
    status() {
        if (!this.exists())
            return 'cofre não inicializado';
        return this.key ? 'cofre desbloqueado neste processo' : 'cofre existe e está bloqueado';
    }
    isUnlocked() {
        return Boolean(this.key && this.data);
    }
    derive(master, salt) {
        return node_crypto_1.default.scryptSync(master, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    }
    initialize(master) {
        if (this.exists())
            throw new Error('cofre já existe');
        if (master.length < 8)
            throw new Error('senha mestra curta demais (mínimo 8 caracteres)');
        (0, util_1.ensureDir)(node_path_1.default.dirname(this.file));
        const salt = node_crypto_1.default.randomBytes(16);
        const key = this.derive(master, salt);
        const data = {
            version: 1,
            kdf: 'scrypt',
            salt: salt.toString('base64'),
            verify: enc(key, VERIFY_TEXT),
            entries: {},
        };
        (0, util_1.writeJsonAtomic)(this.file, data);
        node_fs_1.default.chmodSync(this.file, 0o600);
        this.data = data;
        this.key = key;
    }
    unlock(master) {
        if (!this.exists())
            throw new Error('cofre não inicializado');
        const raw = (0, util_1.readJson)(this.file, undefined);
        if (!raw || raw.version !== 1 || raw.kdf !== 'scrypt')
            throw new Error('formato de cofre inválido');
        const key = this.derive(master, Buffer.from(raw.salt, 'base64'));
        try {
            if (dec(key, raw.verify) !== VERIFY_TEXT)
                throw new Error('verificação inválida');
        }
        catch {
            throw new Error('senha mestra incorreta ou cofre corrompido');
        }
        this.key = key;
        this.data = raw;
    }
    ready() {
        if (!this.key || !this.data)
            throw new Error('cofre bloqueado; desbloqueie com a senha mestra');
        return { key: this.key, data: this.data };
    }
    save() {
        if (!this.data)
            return;
        (0, util_1.writeJsonAtomic)(this.file, this.data);
    }
    set(name, value) {
        if (!/^[A-Za-z0-9_.-]{2,80}$/.test(name))
            throw new Error('nome de segredo inválido; use letras, números, ponto, hífen e underscore');
        if (!value)
            throw new Error('segredo vazio');
        const { key, data } = this.ready();
        const encrypted = enc(key, value);
        const now = (0, util_1.nowIso)();
        const old = data.entries[name];
        data.entries[name] = { ...encrypted, created_at: old?.created_at ?? now, updated_at: now };
        this.save();
    }
    get(name) {
        const { key, data } = this.ready();
        const entry = data.entries[name];
        return entry ? dec(key, entry) : undefined;
    }
    list() {
        const { data } = this.ready();
        return Object.entries(data.entries)
            .map(([name, e]) => ({ name, created_at: e.created_at, updated_at: e.updated_at }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }
    delete(name) {
        const { data } = this.ready();
        const existed = Boolean(data.entries[name]);
        delete data.entries[name];
        if (existed)
            this.save();
        return existed;
    }
    lock() {
        this.key = undefined;
        this.data = undefined;
    }
    exportEncrypted(plaintext, file, master) {
        if (!master)
            throw new Error('informe senha mestra para exportar criptografado');
        const salt = node_crypto_1.default.randomBytes(16);
        const key = this.derive(master, salt);
        const encrypted = enc(key, plaintext);
        const payload = {
            version: 1,
            kind: 'ultravil-export',
            kdf: 'scrypt',
            salt: salt.toString('base64'),
            ...encrypted,
            created_at: (0, util_1.nowIso)(),
        };
        (0, util_1.ensureDir)(node_path_1.default.dirname(file));
        (0, util_1.writeJsonAtomic)(file, payload);
        node_fs_1.default.chmodSync(file, 0o600);
    }
}
exports.Vault = Vault;

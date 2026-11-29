import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, nowIso, readJson, writeJsonAtomic } from './util';

interface VaultEntry {
  nonce: string;
  tag: string;
  data: string;
  created_at: string;
  updated_at: string;
}

interface VaultFile {
  version: 1;
  kdf: 'scrypt';
  salt: string;
  verify: { nonce: string; tag: string; data: string };
  entries: Record<string, VaultEntry>;
}

const VERIFY_TEXT = 'ultravil-vault-v1';

const enc = (key: Buffer, plaintext: string): { nonce: string; tag: string; data: string } => {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
};

const dec = (key: Buffer, value: { nonce: string; tag: string; data: string }): string => {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(value.nonce, 'base64'));
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8');
};

export class Vault {
  private key?: Buffer;
  private data?: VaultFile;
  readonly file: string;

  constructor(home: string) {
    this.file = path.join(home, 'vault.json');
  }

  exists(): boolean {
    return fs.existsSync(this.file);
  }

  status(): string {
    if (!this.exists()) return 'cofre não inicializado';
    return this.key ? 'cofre desbloqueado neste processo' : 'cofre existe e está bloqueado';
  }

  isUnlocked(): boolean {
    return Boolean(this.key && this.data);
  }

  private derive(master: string, salt: Buffer): Buffer {
    return crypto.scryptSync(master, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  }

  initialize(master: string): void {
    if (this.exists()) throw new Error('cofre já existe');
    if (master.length < 8) throw new Error('senha mestra curta demais (mínimo 8 caracteres)');
    ensureDir(path.dirname(this.file));
    const salt = crypto.randomBytes(16);
    const key = this.derive(master, salt);
    const data: VaultFile = {
      version: 1,
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      verify: enc(key, VERIFY_TEXT),
      entries: {},
    };
    writeJsonAtomic(this.file, data);
    fs.chmodSync(this.file, 0o600);
    this.data = data;
    this.key = key;
  }

  unlock(master: string): void {
    if (!this.exists()) throw new Error('cofre não inicializado');
    const raw = readJson<VaultFile | undefined>(this.file, undefined);
    if (!raw || raw.version !== 1 || raw.kdf !== 'scrypt') throw new Error('formato de cofre inválido');
    const key = this.derive(master, Buffer.from(raw.salt, 'base64'));
    try {
      if (dec(key, raw.verify) !== VERIFY_TEXT) throw new Error('verificação inválida');
    } catch {
      throw new Error('senha mestra incorreta ou cofre corrompido');
    }
    this.key = key;
    this.data = raw;
  }

  private ready(): { key: Buffer; data: VaultFile } {
    if (!this.key || !this.data) throw new Error('cofre bloqueado; desbloqueie com a senha mestra');
    return { key: this.key, data: this.data };
  }

  private save(): void {
    if (!this.data) return;
    writeJsonAtomic(this.file, this.data);
  }

  set(name: string, value: string): void {
    if (!/^[A-Za-z0-9_.-]{2,80}$/.test(name)) throw new Error('nome de segredo inválido; use letras, números, ponto, hífen e underscore');
    if (!value) throw new Error('segredo vazio');
    const { key, data } = this.ready();
    const encrypted = enc(key, value);
    const now = nowIso();
    const old = data.entries[name];
    data.entries[name] = { ...encrypted, created_at: old?.created_at ?? now, updated_at: now };
    this.save();
  }

  get(name: string): string | undefined {
    const { key, data } = this.ready();
    const entry = data.entries[name];
    return entry ? dec(key, entry) : undefined;
  }

  list(): Array<{ name: string; created_at: string; updated_at: string }> {
    const { data } = this.ready();
    return Object.entries(data.entries)
      .map(([name, e]) => ({ name, created_at: e.created_at, updated_at: e.updated_at }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  delete(name: string): boolean {
    const { data } = this.ready();
    const existed = Boolean(data.entries[name]);
    delete data.entries[name];
    if (existed) this.save();
    return existed;
  }

  lock(): void {
    this.key = undefined;
    this.data = undefined;
  }

  exportEncrypted(plaintext: string, file: string, master: string): void {
    if (!master) throw new Error('informe senha mestra para exportar criptografado');
    const salt = crypto.randomBytes(16);
    const key = this.derive(master, salt);
    const encrypted = enc(key, plaintext);
    const payload = {
      version: 1,
      kind: 'ultravil-export',
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      ...encrypted,
      created_at: nowIso(),
    };
    ensureDir(path.dirname(file));
    writeJsonAtomic(file, payload);
    fs.chmodSync(file, 0o600);
  }
}

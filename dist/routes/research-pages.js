"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readableText = exports.publicAddress = void 0;
exports.readResearchPage = readResearchPage;
const promises_1 = require("node:dns/promises");
const node_https_1 = require("node:https");
const node_net_1 = require("node:net");
const entities_1 = require("entities");
const privateNetworks = new node_net_1.BlockList();
for (const [ip, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
    ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
])
    privateNetworks.addSubnet(ip, prefix);
const publicAddress = (ip) => (0, node_net_1.isIP)(ip) === 4 && !privateNetworks.check(ip);
exports.publicAddress = publicAddress;
const readableText = (html) => {
    const blocks = [];
    const ignored = /^(?:script|style|template|noscript|svg|iframe|object|head|nav|footer|form)$/;
    const block = /^(?:p|h[1-4]|li|pre)$/;
    let skipped = '';
    let current = '';
    let main = false;
    let size = 0;
    const finish = (raw) => {
        if (size >= 1400)
            return;
        const text = (0, entities_1.decodeHTML)(raw)
            .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
            .replace(/\s+/g, ' ').trim().slice(0, 600);
        if (text.length >= 25) {
            blocks.push(text);
            size += text.length + 1;
        }
    };
    let raw = '';
    for (const [token] of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^<>]*>|[^<]+|</gi)) {
        if (token.startsWith('<!--'))
            continue;
        const tag = /^<(\/?)([a-z][\w-]*)/i.exec(token);
        if (!tag) {
            if (current && !skipped && raw.length < 2400)
                raw += token.slice(0, 2400 - raw.length);
            continue;
        }
        const closing = Boolean(tag[1]);
        const name = tag[2].toLowerCase();
        if (skipped) {
            if (closing && name === skipped)
                skipped = '';
        }
        else if (name === 'main') {
            if (closing && main)
                break;
            if (!closing && !main) {
                main = true;
                blocks.length = 0;
                size = 0;
                raw = '';
                current = '';
            }
        }
        else if (!closing && ignored.test(name)) {
            skipped = name;
        }
        else if (block.test(name)) {
            if (current && (!closing || current === name)) {
                finish(raw);
                raw = '';
                current = '';
                if (main && size >= 1400)
                    break;
            }
            if (!closing)
                current = name;
        }
        else if (name === 'br' && current) {
            raw += ' ';
        }
    }
    return blocks.join('\n').slice(0, 1400);
};
exports.readableText = readableText;
async function readResearchPage(raw) {
    const url = new URL(raw);
    const host = url.hostname.replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.port || url.username || url.password || (0, node_net_1.isIP)(host)
        || !/^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(host) || /\.(?:local|internal|localhost|invalid|test|example)$/i.test(host))
        return '';
    const signal = AbortSignal.timeout(3500);
    const dns = new promises_1.Resolver({ timeout: 900, tries: 1 });
    const addresses = await dns.resolve4(host);
    if (!addresses.length || addresses.some((ip) => !(0, exports.publicAddress)(ip)))
        return '';
    const html = await new Promise((resolve, reject) => {
        const req = (0, node_https_1.get)({
            hostname: addresses[0], servername: host, path: url.pathname + url.search, signal, agent: false,
            headers: { host, accept: 'text/html', 'user-agent': 'Ultravil/0.1 (research CLI; github.com/Hats444/ultravil)' },
        }, (res) => {
            if (res.statusCode !== 200 || !/^text\/html(?:;|$)/i.test(res.headers['content-type'] || '')
                || (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) {
                res.destroy();
                resolve('');
                return;
            }
            const maxBytes = 384 * 1024;
            const chunks = [];
            let size = 0;
            res.on('error', reject);
            res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            res.on('data', (chunk) => {
                chunks.push(chunk.subarray(0, maxBytes - size));
                size += chunk.length;
                if (size >= maxBytes) {
                    resolve(Buffer.concat(chunks).toString('utf8'));
                    res.destroy();
                }
            });
        });
        req.on('error', reject);
    });
    return (0, exports.readableText)(html);
}

"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.truncateTui = exports.runTui = exports.noirFrame = void 0;
const noirFrame = (title, body, width = 44) => {
    const inner = Math.max(20, width - 4);
    const line = `+${'-'.repeat(inner + 2)}+`;
    const clip = (text) => text.length > inner ? `${text.slice(0, Math.max(0, inner - 1))}…` : text.padEnd(inner);
    const rows = [line, `| ${clip(title)} |`, line];
    for (const raw of body.split('\n'))
        rows.push(`| ${clip(raw)} |`);
    rows.push(line);
    return rows.join('\n');
};
exports.noirFrame = noirFrame;
const menu = () => (0, exports.noirFrame)('ULTRAVIL // vant noir', [
    '1 chat        2 arquivos',
    '3 abrir       4 editar linha',
    '5 diff        6 terminal',
    '7 github      8 rotas',
    '9 memoria     0 fila',
    '/comando     q sair',
].join('\n'));
const runTui = async (host) => {
    host.write('\x1b[2J\x1b[H');
    host.write(`${menu()}\n`);
    for (;;) {
        const line = await host.prompt('uv noir> ');
        if (line === undefined)
            return 'TUI fechada';
        const answer = line.trim();
        if (!answer)
            continue;
        if (/^(q|sair)$/i.test(answer))
            return 'TUI fechada';
        try {
            let command = answer;
            if (answer === '1') {
                const text = await host.prompt('pedido> ');
                if (text === undefined)
                    return 'TUI fechada';
                command = text;
            }
            else if (answer === '2')
                command = '/arvore . 3';
            else if (answer === '3') {
                const file = await host.prompt('arquivo[:linha]> ');
                if (file === undefined)
                    return 'TUI fechada';
                command = `/abrir ${file}`;
            }
            else if (answer === '4') {
                const file = await host.prompt('arquivo> ');
                if (file === undefined)
                    return 'TUI fechada';
                const line = await host.prompt('linha> ');
                if (line === undefined)
                    return 'TUI fechada';
                const text = await host.prompt('novo conteúdo da linha> ');
                if (text === undefined)
                    return 'TUI fechada';
                command = `/editar-linha ${file} ${line} ${text}`;
            }
            else if (answer === '5')
                command = '/git diff';
            else if (answer === '6') {
                const cmd = await host.prompt('shell leitura> ');
                if (cmd === undefined)
                    return 'TUI fechada';
                command = `/shell ${cmd}`;
            }
            else if (answer === '7')
                command = '/github status';
            else if (answer === '8')
                command = '/rotas';
            else if (answer === '9')
                command = '/memoria list';
            else if (answer === '0')
                command = '/fila list';
            const out = await host.execute(command);
            host.write(`${(0, exports.truncateTui)(out)}\n`);
        }
        catch (err) {
            host.write(`erro: ${err instanceof Error ? err.message : String(err)}\n`);
        }
    }
};
exports.runTui = runTui;
const truncateTui = (text, max = 1800) => text.length <= max ? text : `${text.slice(0, max)}\n… [saída compactada pela TUI]`;
exports.truncateTui = truncateTui;

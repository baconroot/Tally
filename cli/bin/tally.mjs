#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const DEFAULT_BASE_URL = 'https://tally.baconroot.com';
const CONFIG_DIR = path.join(os.homedir(), '.config', 'tally');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    }
  } catch {
    // ignore malformed config
  }
  return {};
}

function saveConfig(next) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  try {
    fs.chmodSync(CONFIG_PATH, 0o600);
  } catch {
    // ignore on platforms without chmod
  }
}

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  const multiFlags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        const k = arg.slice(2, eq);
        const v = arg.slice(eq + 1);
        flags[k] = v;
        (multiFlags[k] ||= []).push(v);
      } else {
        const k = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[k] = next;
          (multiFlags[k] ||= []).push(next);
          i++;
        } else {
          flags[k] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const aliasMap = {
        c: 'category',
        a: 'account',
        l: 'ledger',
        n: 'note',
        t: 'tag',
        k: 'keyword',
        o: 'org',
        m: 'month',
        y: 'year',
        h: 'help',
        j: 'json',
      };
      const k = aliasMap[arg[1]] || arg[1];
      if (k === 'help' || k === 'json') {
        flags[k] = true;
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[k] = next;
          (multiFlags[k] ||= []).push(next);
          i++;
        } else {
          flags[k] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags, multiFlags };
}

function getAuth(flags) {
  const cfg = loadConfig();
  const apiKey =
    (typeof flags.key === 'string' && flags.key) ||
    process.env.TALLY_API_KEY ||
    cfg.apiKey ||
    '';
  const baseUrl = (
    (typeof flags.url === 'string' && flags.url) ||
    process.env.TALLY_BASE_URL ||
    cfg.baseUrl ||
    DEFAULT_BASE_URL
  ).replace(/\/+$/, '');
  const defaultOrg = cfg.defaultOrg || '';
  return { apiKey, baseUrl, defaultOrg };
}

function fail(msg, asJson = false) {
  if (asJson) {
    process.stderr.write(JSON.stringify({ ok: false, error: msg }) + '\n');
  } else {
    process.stderr.write(`错误: ${msg}\n`);
  }
  process.exit(1);
}

async function apiRequest(auth, method, apiPath, body) {
  if (!auth.apiKey) {
    throw new Error('未配置 API 密钥。请先运行 `tally login --key tly_live_...` 或设置环境变量 TALLY_API_KEY');
  }
  const headers = {
    Authorization: `Bearer ${auth.apiKey}`,
    Accept: 'application/json',
    'User-Agent': 'tally-cli/1.0.0',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${auth.baseUrl}${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function callMcpTool(auth, name, toolArgs = {}) {
  const rpc = await apiRequest(auth, 'POST', '/api/mcp', {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: toolArgs },
  });
  if (rpc.error) {
    throw new Error(rpc.error.message || 'MCP 调用失败');
  }
  const contentText = rpc.result?.content?.[0]?.text || '';
  if (rpc.result?.isError) {
    throw new Error(contentText || '工具执行失败');
  }
  try {
    return JSON.parse(contentText);
  } catch {
    return { text: contentText };
  }
}

function formatMoney(val, currency = 'CNY') {
  const num = Number(val || 0);
  return `${currency} ${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function printHelp() {
  console.log(`Tally CLI — 个人与多人共享记账命令行 & MCP 桥接工具

用法:
  tally <command> [options]

认证与配置:
  tally login --key <tly_live_...> [--url <url>]   验证并保存 API 密钥至 ~/.config/tally/config.json
  tally logout                                     清除本地保存的密钥
  tally whoami                                     查看当前用户与 API 密钥权限范围
  tally spaces                                     列出可访问的个人账本与多人分组
  tally use <分组名或ID>                           设定默认操作空间

记账与查询:
  tally add <expense|income|transfer|refund> <金额> [选项]
      -c, --category <名称>      分类名（支持二级分类如 餐饮-奶茶）
      -a, --account <名称>       账户名（如 微信零钱）
      --to <名称>                转入账户（仅转账）
      -l, --ledger <名称>        账本名
      -n, --note <备注>          备注
      -t, --tag <标签>           标签（可多次传入）
      --currency <币种>          币种代码（外币自动使用实时汇率）
      --rate <汇率>              手动指定汇率
      --date <日期时间>          YYYY-MM-DD 或 YYYY-MM-DDTHH:mm
      --reimburse                标记为待报销垫付
      --split <all|成员1,成员2>   多人分组等额分摊
      --payer <成员名>           指定经手人
      -o, --org <空间>           指定空间名称或 ID

  tally tx list [--month YYYY-MM] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [-k 关键词] [--limit 30]
  tally tx delete <txId> [--org <空间>]
  tally accounts [--org <空间>]                    查看账户与余额
  tally categories [--org <空间>] [--type expense|income]
  tally categories add <名称> --type <expense|income> [--parent <父分类>] [--icon <图标>]
  tally stats [--month YYYY-MM | --year YYYY]      查看收支统计与分类排行
  tally clearing [--org <空间>]                    查看待报销与分摊清算方案
  tally rates [--base CNY] [--refresh] [--convert <金额> <源币种> <目标币种>]
  tally context [--org <空间>]                     拉取完整空间上下文（适合 Agent）

MCP stdio 模式:
  tally mcp                                        启动本地 stdio MCP Server（转发至云端 /api/mcp）

通用选项:
  --json                                           输出纯 JSON（便于 Agent / 脚本解析）
  --key <token>                                    临时指定 API 密钥（也可通过环境变量 TALLY_API_KEY）
  --url <url>                                      服务地址（默认 https://tally.baconroot.com）
`);
}

async function runStdioMcp(auth) {
  if (!auth.apiKey) {
    process.stderr.write(
      'tally mcp: 未检测到 TALLY_API_KEY 或 ~/.config/tally/config.json 登录信息\n'
    );
    process.exit(1);
  }
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) +
          '\n'
      );
      continue;
    }
    try {
      const res = await fetch(`${auth.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'tally-cli-mcp/1.0.0',
        },
        body: JSON.stringify(parsed),
      });
      if (res.status === 202 || res.status === 204) {
        continue;
      }
      const text = await res.text();
      if (text.trim()) {
        process.stdout.write(text.trim() + '\n');
      }
    } catch (err) {
      if (parsed.id !== undefined) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: parsed.id,
            error: { code: -32603, message: String(err?.message || err) },
          }) + '\n'
        );
      }
    }
  }
}

async function main() {
  const { positionals, flags, multiFlags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];
  const asJson = Boolean(flags.json);

  if (!cmd || flags.help || cmd === 'help') {
    printHelp();
    return;
  }

  const auth = getAuth(flags);
  const spaceArg =
    (typeof flags.org === 'string' && flags.org) ||
    (typeof flags.space === 'string' && flags.space) ||
    auth.defaultOrg ||
    undefined;

  try {
    if (cmd === 'mcp') {
      await runStdioMcp(auth);
      return;
    }

    if (cmd === 'login') {
      const key =
        (typeof flags.key === 'string' && flags.key) ||
        positionals[1] ||
        process.env.TALLY_API_KEY;
      if (!key) fail('请提供 API 密钥：tally login --key tly_live_...', asJson);
      const nextAuth = { ...auth, apiKey: key };
      const me = await apiRequest(nextAuth, 'GET', '/api/auth/me');
      const prev = loadConfig();
      saveConfig({
        ...prev,
        apiKey: key,
        baseUrl: nextAuth.baseUrl,
      });
      if (asJson) {
        console.log(JSON.stringify({ ok: true, baseUrl: nextAuth.baseUrl, user: me.user, apiKey: me.apiKey }, null, 2));
      } else {
        console.log(`✓ 已登录 ${me.user.name} (${me.user.email})`);
        if (me.apiKey) {
          console.log(`  密钥：${me.apiKey.name} | 权限：${me.apiKey.permission}`);
        }
        console.log(`  配置已保存至 ${CONFIG_PATH} (0600)`);
      }
      return;
    }

    if (cmd === 'logout') {
      if (fs.existsSync(CONFIG_PATH)) fs.unlinkSync(CONFIG_PATH);
      if (asJson) console.log(JSON.stringify({ ok: true }));
      else console.log('✓ 已清除本地 API 密钥配置');
      return;
    }

    if (cmd === 'whoami') {
      const me = await apiRequest(auth, 'GET', '/api/auth/me');
      if (asJson) {
        console.log(JSON.stringify({ baseUrl: auth.baseUrl, defaultOrg: auth.defaultOrg || null, ...me }, null, 2));
      } else {
        console.log(`用户：${me.user.name} <${me.user.email}>`);
        if (me.apiKey) {
          console.log(`密钥：${me.apiKey.name}（权限：${me.apiKey.permission}）`);
        }
        console.log(`服务：${auth.baseUrl}`);
        if (auth.defaultOrg) console.log(`默认空间：${auth.defaultOrg}`);
        console.log(`可访问空间（${me.organizations.length}）：`);
        for (const o of me.organizations) {
          console.log(`  - ${o.name} [${o.kind === 'personal' ? '个人' : '分组'}] (${o.id}, ${o.base_currency}, ${o.role})`);
        }
      }
      return;
    }

    if (cmd === 'spaces') {
      const out = await callMcpTool(auth, 'list_spaces');
      if (asJson) {
        console.log(JSON.stringify(out, null, 2));
      } else {
        for (const s of out.spaces || []) {
          const mark = auth.defaultOrg && (auth.defaultOrg === s.org_id || auth.defaultOrg === s.name) ? ' *' : '';
          console.log(
            `${s.name}${mark}  (${s.org_id})  [${s.kind === 'personal' ? '个人' : '分组'}]  ${s.base_currency}  ${s.member_count}人  角色:${s.role}`
          );
        }
      }
      return;
    }

    if (cmd === 'use') {
      const target = positionals[1];
      if (!target) fail('请指定空间名称或 ID：tally use <分组名或ID>', asJson);
      const out = await callMcpTool(auth, 'get_space_context', { space: target });
      const prev = loadConfig();
      saveConfig({ ...prev, defaultOrg: out.space.org_id });
      if (asJson) {
        console.log(JSON.stringify({ ok: true, defaultOrg: out.space }, null, 2));
      } else {
        console.log(`✓ 已切换默认空间为「${out.space.name}」(${out.space.org_id})`);
      }
      return;
    }

    if (cmd === 'context') {
      const out = await callMcpTool(auth, 'get_space_context', { space: spaceArg });
      console.log(JSON.stringify(out, null, 2));
      return;
    }

    if (cmd === 'add') {
      const type = positionals[1];
      const amount = Number(positionals[2]);
      if (!['expense', 'income', 'transfer', 'refund'].includes(type) || !Number.isFinite(amount) || amount <= 0) {
        fail('用法：tally add <expense|income|transfer|refund> <金额> [-c 分类] [-a 账户] [-n 备注]', asJson);
      }
      const splitRaw = typeof flags.split === 'string' ? flags.split : '';
      const splitMembers = splitRaw
        ? splitRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
      const out = await callMcpTool(auth, 'record_transaction', {
        space: spaceArg,
        type,
        amount,
        currency: typeof flags.currency === 'string' ? flags.currency : undefined,
        exchange_rate: flags.rate ? Number(flags.rate) : undefined,
        category: typeof flags.category === 'string' ? flags.category : undefined,
        account: typeof flags.account === 'string' ? flags.account : undefined,
        to_account: typeof flags.to === 'string' ? flags.to : undefined,
        ledger: typeof flags.ledger === 'string' ? flags.ledger : undefined,
        occurred_at: typeof flags.date === 'string' ? flags.date : undefined,
        note: typeof flags.note === 'string' ? flags.note : undefined,
        tags: multiFlags.tag || undefined,
        reimburse: Boolean(flags.reimburse),
        split_members: splitMembers,
        payer: typeof flags.payer === 'string' ? flags.payer : undefined,
      });
      if (asJson) {
        console.log(JSON.stringify(out, null, 2));
      } else {
        const tx = out.transaction;
        console.log(
          `✓ 已记一笔 [${tx.space}] ${tx.type} ${formatMoney(tx.amount, tx.currency)}${
            tx.category ? ` · ${tx.category}` : ''
          }${tx.account ? ` · ${tx.account}` : ''}${tx.note ? ` · ${tx.note}` : ''} (${tx.id})`
        );
      }
      return;
    }

    if (cmd === 'tx') {
      const sub = positionals[1] || 'list';
      if (sub === 'list') {
        const out = await callMcpTool(auth, 'list_transactions', {
          space: spaceArg,
          month: typeof flags.month === 'string' ? flags.month : undefined,
          from: typeof flags.from === 'string' ? flags.from : undefined,
          to: typeof flags.to === 'string' ? flags.to : undefined,
          type: typeof flags.type === 'string' ? flags.type : undefined,
          keyword: typeof flags.keyword === 'string' ? flags.keyword : undefined,
          limit: flags.limit ? Number(flags.limit) : 30,
        });
        if (asJson) {
          console.log(JSON.stringify(out, null, 2));
        } else {
          console.log(`${out.space} · 共 ${out.count} 笔流水：`);
          for (const t of out.transactions || []) {
            const sign = t.type === 'income' || t.type === 'refund' ? '+' : '-';
            console.log(
              `  ${t.occurred_at.slice(0, 16).replace('T', ' ')}  ${sign}${formatMoney(t.amount, t.currency)}  ${t.category || t.type}  ${t.note || ''}  [${t.id}]`
            );
          }
        }
        return;
      }
      if (sub === 'delete' || sub === 'rm') {
        const txId = positionals[2];
        if (!txId) fail('请提供流水 ID：tally tx delete <txId>', asJson);
        const out = await callMcpTool(auth, 'delete_transaction', {
          space: spaceArg,
          transaction_id: txId,
        });
        if (asJson) console.log(JSON.stringify(out, null, 2));
        else console.log(`✓ 已移入回收站：${txId}`);
        return;
      }
      fail(`未知子命令：tally tx ${sub}`, asJson);
    }

    if (cmd === 'accounts') {
      const out = await callMcpTool(auth, 'get_space_context', { space: spaceArg });
      if (asJson) {
        console.log(JSON.stringify({ space: out.space, accounts: out.accounts }, null, 2));
      } else {
        console.log(`${out.space.name} 账户列表：`);
        for (const a of out.accounts || []) {
          const bal = a.balance === null ? '已隐藏' : formatMoney(a.balance, a.currency);
          console.log(`  - ${a.name} (${a.type})  ${bal}  [${a.id}]`);
        }
      }
      return;
    }

    if (cmd === 'categories') {
      const sub = positionals[1];
      if (sub === 'add') {
        const catName = positionals[2];
        if (!catName) fail('用法：tally categories add <名称> --type expense|income', asJson);
        const out = await callMcpTool(auth, 'create_category', {
          space: spaceArg,
          type: flags.type === 'income' ? 'income' : 'expense',
          name: catName,
          parent_category: typeof flags.parent === 'string' ? flags.parent : undefined,
          icon: typeof flags.icon === 'string' ? flags.icon : undefined,
          color: typeof flags.color === 'string' ? flags.color : undefined,
        });
        if (asJson) console.log(JSON.stringify(out, null, 2));
        else console.log(`✓ 已创建分类：${out.category.name} (${out.category.id})`);
        return;
      }
      const out = await callMcpTool(auth, 'get_space_context', { space: spaceArg });
      if (asJson) {
        console.log(JSON.stringify({ space: out.space, categories: out.categories }, null, 2));
      } else {
        console.log(`${out.space.name} 支出分类：${out.categories.expense.map((c) => c.name).join('、')}`);
        console.log(`${out.space.name} 收入分类：${out.categories.income.map((c) => c.name).join('、')}`);
      }
      return;
    }

    if (cmd === 'stats') {
      const mode = flags.year ? 'year' : 'month';
      const out = await callMcpTool(auth, 'get_stats_summary', {
        space: spaceArg,
        mode,
        month: typeof flags.month === 'string' ? flags.month : undefined,
        year: typeof flags.year === 'string' ? flags.year : undefined,
      });
      if (asJson) {
        console.log(JSON.stringify(out, null, 2));
      } else {
        const s = out.summary;
        const c = out.base_currency;
        console.log(`${out.space} · ${out.period} 统计：`);
        console.log(`  支出：${formatMoney(s.expense, c)} | 收入：${formatMoney(s.income, c)} | 结余：${formatMoney(s.net, c)} | 笔数：${s.tx_count}`);
        if (out.top_categories?.length) {
          console.log('  分类排行：');
          for (const cat of out.top_categories.slice(0, 6)) {
            console.log(`    - ${cat.name}: ${formatMoney(cat.amount, c)} (${cat.percent}%)`);
          }
        }
      }
      return;
    }

    if (cmd === 'clearing') {
      const out = await callMcpTool(auth, 'get_clearing_status', { space: spaceArg });
      if (asJson) {
        console.log(JSON.stringify(out, null, 2));
      } else {
        const c = out.base_currency;
        console.log(`${out.space} 报销与分摊清算：`);
        for (const m of out.members || []) {
          console.log(
            `  - ${m.name}：待报销 ${formatMoney(m.pending_reimbursement, c)} | 分摊净额 ${formatMoney(m.split_net_balance, c)}`
          );
        }
        if (out.recommended_transfers?.length) {
          console.log('  建议平账转账：');
          for (const tr of out.recommended_transfers) {
            console.log(`    ${tr.from} → ${tr.to}：${formatMoney(tr.amount, c)}`);
          }
        }
      }
      return;
    }

    if (cmd === 'rates') {
      const base = (typeof flags.base === 'string' ? flags.base : 'CNY').toUpperCase();
      const args = { base, refresh: Boolean(flags.refresh) };
      if (flags.convert) {
        const idx = process.argv.indexOf('--convert');
        if (idx >= 0) {
          const amtArg = process.argv[idx + 1];
          const fromArg = process.argv[idx + 2];
          const toArg = process.argv[idx + 3];
          args.amount = Number(amtArg);
          args.from = fromArg && !fromArg.startsWith('-') ? fromArg : undefined;
          args.to = toArg && !toArg.startsWith('-') ? toArg : base;
        }
      }
      const out = await callMcpTool(auth, 'get_exchange_rates', args);
      if (asJson) {
        console.log(JSON.stringify(out, null, 2));
      } else {
        console.log(`实时汇率（基准 ${out.base} · 来源 ${out.source}）：`);
        for (const [code, rate] of Object.entries(out.rates_to_base || {})) {
          if (code === out.base) continue;
          console.log(`  1 ${code} = ${rate} ${out.base}`);
        }
        if (out.conversion) {
          console.log(
            `换算：${out.conversion.amount} ${out.conversion.from} = ${out.conversion.result} ${out.conversion.to}`
          );
        }
      }
      return;
    }

    fail(`未知命令：${cmd}（运行 tally --help 查看用法）`, asJson);
  } catch (err) {
    fail(err?.message || String(err), asJson);
  }
}

main();

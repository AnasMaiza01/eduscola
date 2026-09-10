import { execSync } from 'child_process';
import jwt from 'jsonwebtoken';
const [pathArg, tenant = 'iteam_university', port = '4020'] = process.argv.slice(2);
const list = JSON.parse(execSync('pm2 jlist', { stdio: ['ignore','pipe','ignore'] }).toString());
const name = port === '4020' ? 'eduscola2-prod' : 'eduscola2-backend';
const proc = list.find((p) => p.name === name);
const out = execSync(`pm2 env ${proc.pm_id}`, { stdio: ['ignore','pipe','ignore'] }).toString().replace(/\x1b\[[0-9;]*m/g, '');
const secret = out.match(/^AUTH_SECRET:\s*(.+)$/m)[1].trim();
const token = jwt.sign({ userId: 'ai-fixer-cli', email: `ai-fixer@${tenant}.local`, tenantId: tenant, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 300 });
const res = await fetch(`http://localhost:${port}${pathArg}`, { headers: { Authorization: `Bearer ${token}` } });
const text = await res.text();
try { console.log(JSON.stringify(JSON.parse(text), null, 1)); } catch { console.log(res.status, text.slice(0, 2000)); }

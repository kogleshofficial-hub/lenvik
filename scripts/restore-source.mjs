import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const packed = join(root, 'packed');
const archive = join(packed, 'lenvik-rebuild.tar.gz');
const parts = Array.from({ length: 6 }, (_, index) => join(packed, 'source.part' + String(index).padStart(2, '0')));
if (parts.some(path => !existsSync(path))) throw new Error('The Lenvik source bundle is incomplete.');
writeFileSync(archive, Buffer.concat(parts.map(path => readFileSync(path))));
execFileSync('tar', ['--skip-old-files', '-xzf', archive, '-C', root], { stdio: 'inherit' });
const styleFile = join(root, 'app', 'lenvik.css');
const existing = readFileSync(styleFile, 'utf8');
const patch = "\n/* Lenvik workflow connector patch */\n.lv-workflow-map{grid-template-columns:minmax(0,1fr) 22px minmax(0,1fr) 22px minmax(0,1fr) 22px minmax(0,1fr);align-items:stretch;gap:5px}\n.lv-flow-connector{display:flex;align-items:center;justify-content:center;position:relative;min-width:18px;height:100%;color:var(--lv-muted);opacity:.8}\n.lv-flow-connector span{position:absolute;left:0;right:1px;top:50%;height:1px;background:var(--lv-border);transition:background .2s}\n.lv-flow-connector svg{position:relative;z-index:1;padding:2px;background:var(--lv-bg);color:var(--lv-muted)}\n.lv-flow-connector.passed span{background:var(--lv-green)}\n.lv-flow-connector.passed svg{color:var(--lv-green)}\n.lv-settings-panel{position:fixed;z-index:65;top:68px;right:0;bottom:0;width:min(430px,94vw);max-height:calc(100vh - 68px);overflow-y:auto;margin:0;padding:23px;border:1px solid var(--lv-border);border-right:0;border-radius:12px 0 0 0;background:var(--lv-panel);box-shadow:-24px 0 70px rgba(0,0,0,.35);animation:lv-drawer-in .2s ease-out}\n@keyframes lv-drawer-in{from{transform:translateX(18px);opacity:.65}to{transform:translateX(0);opacity:1}}\n@media(max-width:1300px){.lv-workflow-map{grid-template-columns:1fr;gap:7px}.lv-flow-connector{width:24px;height:20px;margin:auto;transform:rotate(90deg)}.lv-step-card{min-height:0}.lv-step-card small,.lv-step-foot{padding-top:9px}}\n@media(max-width:760px){.lv-settings-panel{top:0;width:min(100%,430px);max-height:100vh;border-radius:0;padding:18px}.lv-flow-connector{height:18px}}\n";
if (!existing.includes('Lenvik workflow connector patch')) appendFileSync(styleFile, patch);

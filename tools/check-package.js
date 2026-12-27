'use strict';
// Run npm pack --dry-run --ignore-scripts --json and validate the actual publish list.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'))[0];
assert.equal(data.version,require('../package.json').version);
const files=new Set(data.files.map(f=>f.path));
for(const file of ['main.js','io-package.json','package.json','README.md','admin/jsonConfig.json','admin/webcomponents/client-file.js','admin/webcomponents/json-file.js','admin/webcomponents/json-file.json','lib/setup.js','lib/support.js','lib/energy.js','lib/write-control.js','tools/find-ism7.js','docs/DE.md','docs/BETA-TESTPLAN.md','LICENSE'])assert.ok(files.has(file),'Missing file: '+file);
for(const file of files)assert.ok(!/(^|\/)(?:\.env[^/]*|node_modules|__pycache__|\.test-tmp|iobroker-data|mapping[^/]*\.json|catalog\.json|scan-progress\.json|energy-accounting\.json)$|\.(?:pfx|p12|pem|key|crt|cer|xml|log|pyc)$/i.test(file),'Prohibited package file: '+file);
console.log('Package contents verified: '+files.size+' files');

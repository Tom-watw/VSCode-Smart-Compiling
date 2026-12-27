const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {build, dependencies} = require('../dist/compiler');

test('Make dependencies with spaces, continuation, # and $', () => {
    const names = dependencies('target: main.cpp a\\ b.h \\\n sub/c\\#d$$.h\n',process.cwd());
    assert.deepEqual(names,['main.cpp','a b.h','sub/c#d$.h'].map(x=>path.resolve(x)));
});

test('real g++: F9, F11, input, invalidation and failure recovery', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(),'智能编译 test-'));
    t.after(()=>fs.rm(root,{force:true,recursive:true}));
    const win = process.platform === 'win32';
    const compiler = process.env.CXX || execFileSync(win?'where.exe':'which',['g++'],{encoding:'utf8'}).split(/\r?\n/)[0];
    const source = path.join(root,'main test.cpp'), header = path.join(root,'a b.h');
    const output = path.join(root, win?'main test.exe':'main test.out');
    const b = {source,output,storage:path.join(root,'cache'),compiler,
        mode:'hash',headers:true,args:['-std=gnu++23','-O2','-Wall']};
    const code = '#include "a b.h"\n#include <cstdio>\nint main(){if consteval {} else {} int n; if(scanf("%d",&n)==1) printf("%d",n+K);}';
    await fs.writeFile(source,code);
    await fs.writeFile(header,'#define K 1\n');
    let count=0;
    const run = (force=false)=>build(b,force,new AbortController().signal,()=>{},()=>count++);
    const result = ()=>execFileSync(output,[],{input:'41\n',encoding:'utf8'});
    assert.equal(await run(),true);
    assert.equal(result(),'42');
    assert.equal(await run(),false);
    await fs.writeFile(source,code);
    assert.equal(await run(),false);
    assert.equal(count,1);
    assert.equal(await run(true),true);
    await fs.writeFile(header,'#define K 2\n');
    assert.equal(await run(),true);
    assert.equal(result(),'43');
    b.args.push('-DLOCAL');
    assert.equal(await run(),true);
    await fs.writeFile(source,'invalid program');
    await assert.rejects(run(),/编译失败/);
    await fs.writeFile(source,code);
    assert.equal(await run(),true);
    await fs.writeFile(output,'invalid binary');
    assert.equal(await run(),true);
    await fs.unlink(output);
    assert.equal(await run(),true);
    await fs.writeFile(source,code+'\n// edit');
    assert.equal(await run(),true);
    assert.equal(await run(),false);
    b.mode='timestamp';
    assert.equal(await run(),true);
    assert.equal(await run(),false);
    b.mode='always';
    assert.equal(await run(),true);
    assert.equal(await run(),true);
    assert.equal((await fs.readdir(root)).some(n=>n.startsWith('.smart-')),false);
});

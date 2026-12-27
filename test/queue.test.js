const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JobQueue} = require('../dist/queue');
test('restart waits for cleanup and discards stale pending jobs',async()=>{
    const q = new JobQueue(), events=[];
    const first=q.submit(async signal=>{
        events.push(1);
        await new Promise(done=>signal.addEventListener('abort',done,{once:true}));
        await new Promise(done=>setImmediate(done));
        events.push(2);
    });
    await new Promise(done=>setImmediate(done));
    const stale=q.submit(async()=>events.push(3));
    const last=q.submit(async()=>events.push(4));
    await Promise.all([first,stale,last]);
    assert.deepEqual(events,[1,2,4]);
    await q.stop();
});

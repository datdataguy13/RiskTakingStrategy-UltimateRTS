// Runs every campaign mission and survival seed at the same time, each in its own process.
const { spawn } = require('child_process'), os = require('os');
const jobs = ['m6', 'survival 1', 'survival 2', 'survival 3', 'm3', 'm4', 'm2', 'm5', 'm1'];
let bad = 0, busy = 0;
const next = () => {
  while (busy < Math.max(2, Math.min(6, os.cpus().length - 2)) && jobs.length) {
    const job = jobs.shift(), p = spawn(process.execPath, [__dirname + '/story-test.js', ...job.split(' ')]);
    let out = ''; busy++;
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('close', code => { busy--; if (code) bad++; console.log(out.trim()); if (!busy && !jobs.length) { console.log(bad ? `FAIL: ${bad} story runs failed` : 'PASS: every mission and survival run'); process.exit(bad ? 1 : 0); } next(); });
  }
};
next();

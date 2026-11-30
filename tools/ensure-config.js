// Creates config/local.json from the example when missing, so Metro can always bundle it.
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'config');
const local = path.join(dir, 'local.json');
if (!fs.existsSync(local)) {
  fs.copyFileSync(path.join(dir, 'local.example.json'), local);
  console.log('Created config/local.json from the example. Fill it (see README).');
}

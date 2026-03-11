function unsupported(functionName: string): never {
  throw new Error(`node:fs.${functionName} is not available in the browser demo bundle.`);
}

export function existsSync(): boolean {
  return false;
}

export const constants = {
  O_RDONLY: 0,
  O_WRONLY: 1,
  O_CREAT: 64,
  O_TRUNC: 512,
  O_NOFOLLOW: 0,
};

export function readFileSync(): never {
  return unsupported("readFileSync");
}

export function writeFileSync(): never {
  return unsupported("writeFileSync");
}

export function statSync(): never {
  return unsupported("statSync");
}

export function lstatSync(): never {
  return unsupported("lstatSync");
}

export function readdirSync(): never {
  return unsupported("readdirSync");
}

export function mkdirSync(): never {
  return unsupported("mkdirSync");
}

export function createReadStream(): never {
  return unsupported("createReadStream");
}

export function createWriteStream(): never {
  return unsupported("createWriteStream");
}

export const promises = {
  access: async () => unsupported("promises.access"),
  appendFile: async () => unsupported("promises.appendFile"),
  mkdir: async () => unsupported("promises.mkdir"),
  open: async () => unsupported("promises.open"),
  readFile: async () => unsupported("promises.readFile"),
  readdir: async () => unsupported("promises.readdir"),
  realpath: async () => unsupported("promises.realpath"),
  stat: async () => unsupported("promises.stat"),
  writeFile: async () => unsupported("promises.writeFile"),
};

const fs = {
  existsSync,
  constants,
  readFileSync,
  writeFileSync,
  statSync,
  lstatSync,
  readdirSync,
  mkdirSync,
  createReadStream,
  createWriteStream,
  promises,
};

export default fs;

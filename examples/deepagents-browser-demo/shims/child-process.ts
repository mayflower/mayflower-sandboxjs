function unsupported(functionName: string): never {
  throw new Error(`node:child_process.${functionName} is not available in the browser demo bundle.`);
}

export function spawn(): never {
  return unsupported("spawn");
}

export function exec(): never {
  return unsupported("exec");
}

export function execFile(): never {
  return unsupported("execFile");
}

export function fork(): never {
  return unsupported("fork");
}

const childProcess = {
  spawn,
  exec,
  execFile,
  fork,
};

export default childProcess;

function unsupported(functionName: string): never {
  throw new Error(`node:fs/promises.${functionName} is not available in the browser demo bundle.`);
}

export async function access(): Promise<void> {
  return unsupported("access");
}

export async function appendFile(): Promise<void> {
  return unsupported("appendFile");
}

export async function mkdir(): Promise<void> {
  return unsupported("mkdir");
}

export async function open(): Promise<never> {
  return unsupported("open");
}

export async function readFile(): Promise<Uint8Array> {
  return unsupported("readFile");
}

export async function readdir(): Promise<string[]> {
  return unsupported("readdir");
}

export async function realpath(): Promise<string> {
  return unsupported("realpath");
}

export async function stat(): Promise<unknown> {
  return unsupported("stat");
}

export async function writeFile(): Promise<void> {
  return unsupported("writeFile");
}

const fsPromises = {
  access,
  appendFile,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  stat,
  writeFile,
};

export default fsPromises;

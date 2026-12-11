const recipes = {
  'redhat.vscode-yaml': {
    language: 'yaml',
    path: 'dist/languageserver.js',
    maxBytes: 8 * 1024 * 1024,
  },
  'rust-lang.rust-analyzer': {
    language: 'rust',
    path: process.platform === 'win32' ? 'server/rust-analyzer.exe' : 'server/rust-analyzer',
    maxBytes: 96 * 1024 * 1024,
  },
} as const;

export function extensionRecipe(id: string) {
  const key = id.toLowerCase();
  return Object.hasOwn(recipes, key) ? recipes[key as keyof typeof recipes] : undefined;
}

export function rustTarget(): string | undefined {
  const { arch, platform } = process;
  if (!['win32', 'darwin', 'linux'].includes(platform) || !['x64', 'arm64'].includes(arch))
    return undefined;
  if (platform === 'linux') {
    const { header } = process.report.getReport() as { header: { glibcVersionRuntime?: string } };
    if (!header.glibcVersionRuntime) return `alpine-${arch}`;
  }
  return `${platform}-${arch}`;
}

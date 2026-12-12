// The language of a file from its name, for coloring its code on the phone (highlight.js). The
// window has the same maps in renderer.js; test/code-langs.test.js checks they stay the same.

const EXT_LANG = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx',
  json: 'json', jsonc: 'json', json5: 'json', webmanifest: 'json',
  css: 'css', scss: 'css', less: 'css', html: 'html', htm: 'html', vue: 'html', svelte: 'html',
  md: 'md', markdown: 'md', mdx: 'md', py: 'py', pyi: 'py',
  xml: 'xml', svg: 'xml', plist: 'xml', xib: 'xml', storyboard: 'xml', csproj: 'xml', xaml: 'xml',
  yml: 'yaml', yaml: 'yaml', sql: 'sql', rs: 'rust', go: 'go', java: 'java',
  c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', m: 'cpp', mm: 'cpp',
  php: 'php', sh: 'shell', bash: 'shell', zsh: 'shell', command: 'shell', rb: 'ruby', rake: 'ruby',
  gemspec: 'ruby', swift: 'swift', toml: 'toml', kt: 'kotlin', kts: 'kotlin', cs: 'csharp',
  dart: 'dart', scala: 'scala', lua: 'lua', diff: 'diff', patch: 'diff', ini: 'props',
  properties: 'props', cfg: 'props', conf: 'props', env: 'shell', ps1: 'ps', psm1: 'ps',
};
const NAME_LANG = {
  dockerfile: 'docker', makefile: 'shell', gemfile: 'ruby', rakefile: 'ruby', podfile: 'ruby',
  '.gitignore': 'props', '.gitattributes': 'props', '.editorconfig': 'props', '.npmrc': 'props',
  '.env': 'shell', '.zshrc': 'shell', '.bashrc': 'shell', '.prettierrc': 'json', '.eslintrc': 'json',
};
function langKey(rel) {
  const name = String(rel).split('/').pop().toLowerCase();
  if (NAME_LANG[name]) return NAME_LANG[name];
  if (name.startsWith('.env')) return 'shell';
  if (name.startsWith('dockerfile')) return 'docker';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? EXT_LANG[name.slice(dot + 1)] || null : null;
}

module.exports = { langKey };

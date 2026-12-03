// 0B.4: the TextMate grammars of tm-grammars, imported one by one (each is its own chunk).
declare module 'tm-grammars/grammars/*.json' {
  const grammar: Record<string, unknown>;
  export default grammar;
}

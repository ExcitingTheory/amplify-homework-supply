/**
 * English consonant-skeleton phonetic key, in the spirit of Metaphone.
 * Two spellings that sound alike collapse to the same or a nearby key:
 *   photosynthesis / fotosynthesis -> "ftsnts"
 *   hyperbole / hyperbowl          -> "hprbl"
 * Applied to both strings, so rules only need to be consistent, not
 * linguistically complete.
 */
export function phoneticKey(word: string): string {
  let s = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!s) return "";
  const rules: Array<[RegExp, string]> = [
    [/^kn/, "n"],
    [/^ps/, "s"],
    [/^wr/, "r"],
    [/^x/, "s"],
    [/(t|s|c|sh)i(o|a)n/g, "shn"], // -tion -sion -cian
    [/shon/g, "shn"],
    [/tch/g, "ch"],
    [/sch/g, "sk"],
    [/ph/g, "f"],
    [/gh/g, ""],
    [/ch/g, "k"], // Greek-origin science words: chlorophyll, chromosome
    [/ck/g, "k"],
    [/c(?=[eiy])/g, "s"],
    [/c/g, "k"],
    [/q/g, "k"],
    [/x/g, "ks"],
    [/z/g, "s"],
    [/dg/g, "j"],
    [/wh/g, "w"],
    [/w(?![aeiou])/g, ""], // w after a vowel is part of the vowel sound (bowl)
    [/(?<=.)h/g, ""], // silent h after the first letter
    [/y/g, "i"],
  ];
  for (const [re, rep] of rules) s = s.replace(re, rep);
  const first = s[0];
  const rest = s.slice(1).replace(/[aeiou]/g, "");
  return (first + rest).replace(/(.)\1+/g, "$1");
}

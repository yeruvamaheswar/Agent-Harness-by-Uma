// Type and lint suppressions that hide a problem instead of fixing it. tests/hygiene.test.ts gates this repo with them;
// harness harden counts them in other repos. Built from parts so this file does not match itself.
export const SUPPRESSIONS=['\\b'+['as','any'].join(' ')+'\\b','@ts-'+'ignore','@ts-'+'expect-error','@ts-'+'nocheck','eslint-'+'disable','#\\s*'+'noqa','type:\\s*'+'ignore'];
export const suppressionHits=(text:string)=>SUPPRESSIONS.filter(p=>new RegExp(p).test(text));

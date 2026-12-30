// 从 PDF 里取正文文字(零依赖,只用已有的 fflate):解压每个 FlateDecode 流,把画字指令里的字面量字符串 (…) 接起来。
// ponytail: 只认单字节编码(WinAnsi)的字面量字符串,不解 ToUnicode / 十六进制串、不还原版面 —— 够在 Word / InDesign
// 导出的报告里按句式找一个数。标题等用 Identity-H 字体的字取不到;真要读表格或整页再换 PDF 库。
import { unzlibSync } from 'fflate';

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '', f: '' };

/** 一段内容流里的文字。TJ 数组里的字距数字直接丢掉,所以少数字体的词间空格会缺,调用方的正则要用 \s* 容忍 */
export function contentText(content: string): string {
  return [...content.matchAll(/\(((?:\\[\s\S]|[^\\()])*)\)/g)]
    .map(([, s]) => s.replace(/\\([\s\S])/g, (_, c: string) => ESCAPES[c] ?? c))
    .join('');
}

/** 每个含文字的内容流一段(大致一页一段) */
export function pdfTexts(buf: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buf);
  // latin1:一个字节对一个字符,字符串下标可以直接当字节下标用
  const raw = new TextDecoder('latin1').decode(bytes);
  if (!raw.startsWith('%PDF-')) throw new Error('不是 PDF');

  return [...raw.matchAll(/(?<!end)stream\r?\n/g)].flatMap((m) => {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    const content = inflate(bytes.subarray(start, end));
    return /\bBT\b/.test(content) ? [contentText(content)] : [];
  });
}

// 图片 / 字体等流解不开或不是 deflate,跳过即可:要找的句子没找到时由调用方抛错
function inflate(data: Uint8Array): string {
  try {
    return new TextDecoder('latin1').decode(unzlibSync(data));
  } catch {
    return '';
  }
}

export interface MessagePiece {
  text: string;
  /** Set when the piece is a link. */
  href?: string;
}

const TOKEN = /https?:\/\/[^\s<>"]+|(?<![\w/#])(?:([\w.-]+)\/([\w.-]+))?#(\d+)\b/g;

/** Drops sentence punctuation, and a ")" that does not close a "(" inside the URL. */
function trimUrl(url: string): string {
  let end = url.length;
  for (;;) {
    const last = url[end - 1];
    if (last && ".,:;!?'".includes(last)) {
      end -= 1;
    } else if (last === ")") {
      const inner = url.slice(0, end);
      const opens = inner.split("(").length - 1;
      const closes = inner.split(")").length - 1;
      if (closes <= opens) break;
      end -= 1;
    } else {
      break;
    }
  }
  return url.slice(0, end);
}

/**
 * Splits a commit message into text and links: URLs, and the issue and pull
 * request references GitHub links (#12, owner/repo#12).
 */
export function linkifyMessage(
  message: string,
  repo: { owner: string; repo: string },
): MessagePiece[] {
  const pieces: MessagePiece[] = [];
  let plain = "";
  let at = 0;
  for (const match of message.matchAll(TOKEN)) {
    const [token, owner, name, number] = match;
    let text = token;
    let href: string;
    if (number === undefined) {
      text = trimUrl(token);
      href = text;
    } else {
      href = `https://github.com/${owner ?? repo.owner}/${name ?? repo.repo}/issues/${number}`;
    }
    plain += message.slice(at, match.index);
    if (plain) pieces.push({ text: plain });
    plain = "";
    pieces.push({ text, href });
    at = match.index + text.length;
  }
  plain += message.slice(at);
  if (plain) pieces.push({ text: plain });
  return pieces;
}

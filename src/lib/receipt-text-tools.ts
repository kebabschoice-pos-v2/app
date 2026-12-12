/**
 * Text formatting and wrapping utilities for Thermal ESC/POS receipts
 * Ensures strict word-boundary wrapping and exact two-column line length.
 */

/**
 * Strict word-boundary wrapping: never breaks words across lines unless
 * a single word itself exceeds maxChars.
 */
export function wrapWordBoundaryText(text: string, maxChars: number): string[] {
  if (!text) return [];
  const lines: string[] = [];
  const paragraphs = String(text).split(/\r?\n/);

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = "";

    for (const word of words) {
      if (!currentLine) {
        if (word.length <= maxChars) {
          currentLine = word;
        } else {
          // Word itself exceeds maxChars - chunk it
          let remaining = word;
          while (remaining.length > maxChars) {
            lines.push(remaining.slice(0, maxChars));
            remaining = remaining.slice(maxChars);
          }
          currentLine = remaining;
        }
      } else {
        if (currentLine.length + 1 + word.length <= maxChars) {
          currentLine += " " + word;
        } else {
          lines.push(currentLine);
          if (word.length <= maxChars) {
            currentLine = word;
          } else {
            let remaining = word;
            while (remaining.length > maxChars) {
              lines.push(remaining.slice(0, maxChars));
              remaining = remaining.slice(maxChars);
            }
            currentLine = remaining;
          }
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines;
}

/**
 * Two-column aligned row: left label left-aligned, right value right-aligned.
 * Guarantees output line length is EXACTLY `width` chars, prioritizing the right
 * value and shortening the left label when the combined text exceeds `width`.
 */
export function formatTwoColumn(left: string, right: string, width: number): string {
  const cleanLeft = String(left || "").trim();
  const cleanRight = String(right || "").trim();
  const maxWidth = Math.max(0, Math.floor(width));
  if (maxWidth === 0) return "";

  if (!cleanRight) {
    const finalLeft = cleanLeft.slice(0, maxWidth);
    return finalLeft + " ".repeat(maxWidth - finalLeft.length);
  }

  const rightWidth = maxWidth - 1;
  let finalRight = cleanRight;
  if (finalRight.length > rightWidth) {
    if (rightWidth === 0) {
      finalRight = "";
    } else if (rightWidth <= 3) {
      finalRight = cleanRight.slice(-rightWidth);
    } else {
      finalRight = `...${cleanRight.slice(-(rightWidth - 3))}`;
    }
  }
  const leftWidth = Math.max(0, maxWidth - finalRight.length - 1);
  let finalLeft = cleanLeft;
  if (finalLeft.length > leftWidth) {
    finalLeft = leftWidth <= 3
      ? cleanLeft.slice(0, leftWidth)
      : `${cleanLeft.slice(0, leftWidth - 3)}...`;
  }
  const spacesNeeded = Math.max(1, maxWidth - finalLeft.length - finalRight.length);
  return finalLeft + " ".repeat(spacesNeeded) + finalRight;
}

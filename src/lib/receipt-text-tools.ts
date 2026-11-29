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
 * Guarantees output line length is EXACTLY `width` chars, truncating right side
 * with ellipsis if combined length exceeds `width`.
 */
export function formatTwoColumn(left: string, right: string, width: number): string {
  const cleanLeft = String(left || "").trim();
  const cleanRight = String(right || "").trim();

  const minGap = 1;
  const availableForRight = width - cleanLeft.length - minGap;

  let finalRight = cleanRight;
  if (availableForRight < 1) {
    // Left alone fills the line
    const truncatedLeft = cleanLeft.slice(0, width - 4) + "...";
    return formatTwoColumn(truncatedLeft, cleanRight, width);
  }

  if (finalRight.length > availableForRight) {
    if (availableForRight > 3) {
      finalRight = finalRight.slice(0, availableForRight - 3) + "...";
    } else {
      finalRight = finalRight.slice(0, availableForRight);
    }
  }

  const spacesNeeded = Math.max(1, width - cleanLeft.length - finalRight.length);
  return cleanLeft + " ".repeat(spacesNeeded) + finalRight;
}

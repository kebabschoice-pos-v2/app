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

export interface EscPosReceiptModifierLine {
  label: string;
  amount?: string;
}

export interface EscPosReceiptItemBlock {
  label: string;
  mainAmount: string;
  modifiers: EscPosReceiptModifierLine[];
}

export function encodeEscPosReceiptItemBlock(
  item: EscPosReceiptItemBlock,
  width: number,
  options?: { emphasize?: boolean; menuLarge?: boolean; itemBold?: boolean },
): Uint8Array {
  const maxChars = Math.max(1, Math.floor(width));
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  const appendText = (text: string) => bytes.push(...encoder.encode(text));
  const appendLine = (text: string) => appendText(`${text}\n`);

  const menuLarge = options?.menuLarge === true || options?.emphasize === true;
  const itemBold = options?.itemBold !== false;
  // Menu Normal -> NORMAL + BOLD; Besar -> double-height + BOLD.
  // Always emit the size command explicitly so a body font_size of "lg"
  // never leaks double-height into Normal menu rows.
  if (menuLarge) bytes.push(0x1d, 0x21, 0x01);
  else bytes.push(0x1d, 0x21, 0x00);
  if (itemBold) bytes.push(0x1b, 0x45, 0x01);
  const mainAmount = String(item.mainAmount || "").trim();
  const nameWidth = Math.max(1, maxChars - mainAmount.length - 1);
  const nameLines = wrapWordBoundaryText(item.label, nameWidth);
  if (nameLines.length > 0) {
    appendLine(formatTwoColumn(nameLines[0]!, mainAmount, maxChars));
    for (const line of nameLines.slice(1)) appendLine(formatTwoColumn(line, "", maxChars));
  }
  if (menuLarge) bytes.push(0x1d, 0x21, 0x00);
  if (itemBold) bytes.push(0x1b, 0x45, 0x00);

  for (const modifier of item.modifiers || []) {
    const prefix = "  - ";
    if (modifier.amount) {
      const amount = String(modifier.amount).trim();
      const labelWidth = Math.max(1, maxChars - amount.length - 1 - prefix.length);
      const modifierLines = wrapWordBoundaryText(modifier.label, labelWidth);
      if (modifierLines.length > 0) {
        appendLine(`  ${formatTwoColumn(`- ${modifierLines[0]}`, amount, maxChars - 2)}`);
        for (const line of modifierLines.slice(1)) {
          appendLine(`  ${formatTwoColumn(`- ${line}`, "", maxChars - 2)}`);
        }
      }
    } else {
      for (const line of wrapWordBoundaryText(modifier.label, maxChars - prefix.length)) {
        appendLine(`${prefix}${line}`);
      }
    }
  }

  return new Uint8Array(bytes);
}

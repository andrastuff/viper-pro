import { randomUUID } from "node:crypto";

export interface EmailAttachment { readonly fileName: string; readonly contentType: string; readonly content: Buffer }

const base64Lines = (content: Buffer) => content.toString("base64").replace(/.{76}(?=.)/g, "$&\r\n");
/** File names are reduced to a safe set, so they can never break out of the header. */
const safeName = (name: string) => name.replace(/[^\w.-]+/g, "_").slice(0, 120) || "file";

/** Headers and body of a multipart/mixed message; base64 lines never start with a dot, so no stuffing is needed. */
export function multipartMessage(body: string, attachments: readonly EmailAttachment[]): { headers: string[]; content: string } {
  const boundary = `viper-${randomUUID()}`;
  const text = [`--${boundary}`, "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", base64Lines(Buffer.from(body, "utf8"))];
  const files = attachments.flatMap(file => [`--${boundary}`, `Content-Type: ${file.contentType.replace(/[\r\n]+/g, " ")}`,
    "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${safeName(file.fileName)}"`, "", base64Lines(file.content)]);
  return { headers: [`Content-Type: multipart/mixed; boundary="${boundary}"`], content: [...text, ...files, `--${boundary}--`].join("\r\n") };
}

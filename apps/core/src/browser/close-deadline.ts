export async function confirmClose(work: Promise<void>, timeoutMs: number, resource: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([work, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${resource} cleanup unconfirmed; inspect before retrying`)), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

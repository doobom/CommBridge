// 浏览器安全（无 Node Buffer 依赖）的 base64 编解码
// 渲染进程在 nodeIntegration:false + contextIsolation:true 下没有 Buffer 全局，
// 所有二进制均以 base64 字符串跨进程传输，故统一在此处理编解码。

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000; // 避免 apply 参数过长
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

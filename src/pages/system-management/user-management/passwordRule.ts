// 新增和重置密码共用同一条规则。Vite 开发服务器配合后端 pnpm dev 使用。
const minLength = import.meta.env.DEV ? 8 : 15;
export const passwordLengthRange = `${minLength}～128`;
export const passwordLengthRule = {
  min: minLength,
  max: 128,
  message: `密码长度须为 ${passwordLengthRange} 个字符`,
};

/**
 * 输入框旁的 ⓘ 提示：hover 或键盘聚焦时显示多行浮窗。
 * 文案由调用方用 t() 翻译后传入，组件自身不产生 i18n key。
 * 之所以不用原生 title：原生 tooltip 有延迟、不能换行、样式与主题不一致。
 */
export default function HintTip({ tip }: { tip: string }) {
  return (
    <span className="hint-tip" data-tip={tip} tabIndex={0} role="note" aria-label={tip}>
      i
    </span>
  );
}

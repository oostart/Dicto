// 主进程与渲染层共用同一份字典与取值逻辑，但两个进程各持一份 locale 状态
export { setLocale as setMainLocale, t as tm } from '../src/i18n'

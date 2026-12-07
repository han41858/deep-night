import { state } from '../../state';
import { message } from '../../message';

export const app = {
  name: message.get('appName'),
  color: { range: { primary: { h: 243, s: 30 } }, contrast: { start: 17, end: 83 }, shades: 14 },
  accent: { hsl: { h: 239, s: 84, l: 67 }, rgb: { r: 99, g: 102, b: 241 } },
  font: state.get.default().theme.font,
  background: {
    ...state.get.default().theme.background,
    color: { hsl: { h: 244, s: 47, l: 20 }, rgb: { r: 30, g: 27, b: 75 } }
  },
  radius: state.get.default().theme.radius,
  shadow: state.get.default().theme.shadow,
  style: state.get.default().theme.style,
  shade: state.get.default().theme.shade,
  opacity: state.get.default().theme.opacity,
  layout: state.get.default().theme.layout,
  header: state.get.default().theme.header,
  bookmark: state.get.default().theme.bookmark,
  group: state.get.default().theme.group,
  toolbar: state.get.default().theme.toolbar
};

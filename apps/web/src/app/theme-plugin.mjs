import daisyTheme from "daisyui/theme";
import plugin from "tailwindcss/plugin";
import { themes } from "../themes.ts";

function tokens({ palette, dark }) {
  if (!palette) return { "--color-card": "var(--color-base-100)" };

  const colors = dark ? palette.dark : palette.light;
  const scheme = dark ? "dark" : "light";
  if (Array.isArray(colors)) {
    const [base, content, primary, secondary] = colors;
    return {
      "color-scheme": scheme,
      "--color-base-100": base,
      "--color-base-content": content,
      "--color-primary": primary,
      "--color-secondary": secondary
    };
  }

  const [base, inset, border, content] = colors.base;
  const [primary, primaryContent] = colors.primary;
  const [secondary, secondaryContent] = colors.secondary;
  const [info, success, warning, error] = colors.status;
  const [box, field, selector] = palette.radius;
  return {
    default: palette.system && !dark,
    prefersdark: palette.system && dark,
    "color-scheme": scheme,
    "--color-base-100": base,
    "--color-base-200": inset,
    "--color-base-300": border,
    "--color-base-content": content,
    "--color-neutral": border,
    "--color-neutral-content": content,
    "--color-primary": primary,
    "--color-primary-content": primaryContent,
    "--color-secondary": secondary,
    "--color-secondary-content": secondaryContent,
    "--color-accent": primary,
    "--color-accent-content": primaryContent,
    "--color-info": info,
    "--color-info-content": primaryContent,
    "--color-success": success,
    "--color-success-content": base,
    "--color-warning": warning,
    "--color-warning-content": dark ? base : content,
    "--color-error": error,
    "--color-error-content": colors.errorContent,
    "--color-card": colors.card,
    "--radius-box": box,
    "--radius-field": field,
    "--radius-selector": selector,
    "--size-selector": "0.25rem",
    "--size-field": "0.25rem",
    "--border": palette.border,
    "--depth": String(palette.depth),
    "--noise": String(palette.noise)
  };
}

export default plugin((api) => {
  for (const theme of themes) {
    daisyTheme({ name: theme.value, ...tokens(theme) }).handler(api);
  }
});

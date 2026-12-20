/** 画面の左上の名前。 */
export const BRAND_NAME = "Agent";

export function BrandLogo(_props: { height?: number }) {
  return <span className="text-base font-semibold">{BRAND_NAME}</span>;
}

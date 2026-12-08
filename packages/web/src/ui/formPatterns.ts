import type { UiPart } from "../types";

export type FormPattern = {
  id: string;
  label: string;
  part: Extract<UiPart, { kind: "forms" }>;
};

/** Controlled forms 組立パターン。1テーマ＝1カード。欄はカード内で span 左右配置可。 */
export const FORM_PATTERNS: FormPattern[] = [
  {
    id: "missing",
    label: "missing — 欠損",
    part: {
      kind: "forms",
      title: "不足している前提",
      commit: "speak_summary",
      sections: [
        {
          id: "gap",
          span: 2,
          fields: [
            { id: "price", label: "価格", type: "currency", min: 0, span: 1 },
            { id: "quantity", label: "数量", type: "number", min: 0, span: 1 },
            {
              id: "category",
              label: "分類",
              type: "select",
              options: ["stationery", "appliance", "food"],
              span: 2
            }
          ]
        }
      ]
    }
  },
  {
    id: "budget",
    label: "budget — 予算",
    part: {
      kind: "forms",
      title: "予算",
      commit: "speak_summary",
      sections: [
        {
          id: "budget",
          span: 2,
          fields: [
            { id: "amount", label: "予算額", type: "currency", value: 500_000, min: 0, span: 2 },
            { id: "discount", label: "割引率 %", type: "slider", min: 0, max: 5, step: 0.05, value: 1.2 },
            { id: "months", label: "期間（月）", type: "stepper", min: 1, max: 24, value: 12, span: 1 },
            { id: "people", label: "人数", type: "number", min: 1, value: 1, span: 1 },
            { id: "installments", label: "分割払いあり", type: "switch", value: false, span: 1 },
            { id: "variable", label: "変動あり", type: "checkbox", value: true, span: 1 }
          ]
        }
      ]
    }
  },
  {
    id: "item",
    label: "item — 商品メモ",
    part: {
      kind: "forms",
      title: "商品メモ",
      commit: "speak_summary",
      sections: [
        {
          id: "item",
          span: 2,
          fields: [
            {
              id: "class",
              label: "種別",
              type: "radio",
              options: ["本", "文具", "雑貨"],
              value: "本"
            },
            { id: "ask", label: "販売価格", type: "currency", value: 3_800, span: 2 },
            { id: "memo", label: "メモ", type: "textarea", value: "" },
            { id: "tags", label: "タグ", type: "tags", value: ["人気"] }
          ]
        }
      ]
    }
  },
  {
    id: "intake",
    label: "intake — 受付",
    part: {
      kind: "forms",
      title: "受付",
      commit: "speak_summary",
      submitLabel: "送信",
      sections: [
        {
          id: "intake",
          span: 2,
          fields: [
            { id: "name", label: "氏名", type: "text", required: true, span: 1 },
            { id: "secret", label: "確認コード", type: "sensitive", span: 1 },
            { id: "visit", label: "希望日", type: "date" },
            { id: "consent", label: "連絡に同意", type: "checkbox", required: true, value: false, span: 2 }
          ]
        }
      ]
    }
  },
  {
    id: "filter",
    label: "filter — 絞り込み",
    part: {
      kind: "forms",
      title: "絞り込み",
      commit: "speak_summary",
      sections: [
        {
          id: "filters",
          span: 2,
          fields: [
            {
              id: "area",
              label: "エリア",
              type: "select",
              options: ["23区", "横浜", "さいたま"],
              value: "23区",
              span: 1
            },
            { id: "stock", label: "在庫ありのみ", type: "switch", value: false, span: 1 },
            { id: "distance", label: "距離 km まで", type: "slider", min: 1, max: 20, value: 10 },
            { id: "keywords", label: "キーワード", type: "tags", value: [] }
          ]
        }
      ]
    }
  }
];

import type { AccountType } from './types';

export interface DefaultCategorySeed {
  type: 'expense' | 'income';
  name: string;
  icon: string;
  color: string;
}

/**
 * Full 28 Expense + 10 Income iCost-grade category presets matching iCost's iconic 4×7 grid
 */
export const DEFAULT_CATEGORIES: DefaultCategorySeed[] = [
  // Row 1 (Unified iCost signature coral #DF6E5B — users can customize any individual category color!)
  { type: 'expense', name: '餐饮', icon: 'bowl', color: '#DF6E5B' },
  { type: 'expense', name: '购物', icon: 'shopping-cart', color: '#DF6E5B' },
  { type: 'expense', name: '服饰', icon: 'tshirt', color: '#DF6E5B' },
  { type: 'expense', name: '日用', icon: 'bottle', color: '#DF6E5B' },
  { type: 'expense', name: '数码', icon: 'iphone', color: '#DF6E5B' },
  { type: 'expense', name: '美妆', icon: 'lipstick', color: '#DF6E5B' },
  { type: 'expense', name: '护肤', icon: 'lotion', color: '#DF6E5B' },

  // Row 2
  { type: 'expense', name: '应用软件', icon: 'app-store', color: '#DF6E5B' },
  { type: 'expense', name: '住房', icon: 'home', color: '#DF6E5B' },
  { type: 'expense', name: '交通', icon: 'bus', color: '#DF6E5B' },
  { type: 'expense', name: '娱乐', icon: 'game', color: '#DF6E5B' },
  { type: 'expense', name: '医疗', icon: 'heartbeat', color: '#DF6E5B' },
  { type: 'expense', name: '通讯', icon: 'phone', color: '#DF6E5B' },
  { type: 'expense', name: '汽车', icon: 'car', color: '#DF6E5B' },

  // Row 3
  { type: 'expense', name: '学习', icon: 'book-open', color: '#DF6E5B' },
  { type: 'expense', name: '办公', icon: 'printer', color: '#DF6E5B' },
  { type: 'expense', name: '运动', icon: 'badminton', color: '#DF6E5B' },
  { type: 'expense', name: '社交', icon: 'peoples', color: '#DF6E5B' },
  { type: 'expense', name: '人情', icon: 'red-envelope', color: '#DF6E5B' },
  { type: 'expense', name: '育儿', icon: 'baby-bottle', color: '#DF6E5B' },
  { type: 'expense', name: '宠物', icon: 'cat', color: '#DF6E5B' },

  // Row 4
  { type: 'expense', name: '旅行', icon: 'luggage', color: '#DF6E5B' },
  { type: 'expense', name: '度假', icon: 'beach', color: '#DF6E5B' },
  { type: 'expense', name: '烟酒', icon: 'wine', color: '#DF6E5B' },
  { type: 'expense', name: '零食饮品', icon: 'tea-drink', color: '#DF6E5B' },
  { type: 'expense', name: '水电网费', icon: 'lightning', color: '#DF6E5B' },
  { type: 'expense', name: '快递物流', icon: 'delivery', color: '#DF6E5B' },
  { type: 'expense', name: '其他', icon: 'finance', color: '#DF6E5B' },

  // Income (Full iCost income categories matching real iCost!)
  { type: 'income', name: '工资', icon: 'bank-card', color: '#2EC04F' },
  { type: 'income', name: '奖金', icon: 'financing', color: '#2EC04F' },
  { type: 'income', name: '加班', icon: 'laptop', color: '#2EC04F' },
  { type: 'income', name: '福利', icon: 'gold-medal', color: '#2EC04F' },
  { type: 'income', name: '公积金', icon: 'home', color: '#2EC04F' },
  { type: 'income', name: '红包', icon: 'red-envelope', color: '#2EC04F' },
  { type: 'income', name: '兼职', icon: 'briefcase', color: '#2EC04F' },
  { type: 'income', name: '副业', icon: 'keyboard', color: '#2EC04F' },
  { type: 'income', name: '退税', icon: 'currency', color: '#2EC04F' },
  { type: 'income', name: '投资', icon: 'stock', color: '#2EC04F' },
  { type: 'income', name: '意外收入', icon: 'wallet', color: '#2EC04F' },
];

export const ACCOUNT_TYPE_META: Record<
  AccountType,
  { label: string; group: 'asset' | 'liability' | 'clearing'; icon: string; defaultColor: string }
> = {
  wechat: { label: '微信', group: 'asset', icon: 'wechat', defaultColor: '#22C55E' },
  alipay: { label: '支付宝', group: 'asset', icon: 'alipay', defaultColor: '#007DFF' },
  bank: { label: '储蓄卡 / 银行账户', group: 'asset', icon: 'bank-card', defaultColor: '#F5B427' },
  cash: { label: '现金', group: 'asset', icon: 'paper-money', defaultColor: '#52BC6C' },
  investment: { label: '理财 / 定期', group: 'asset', icon: 'funds', defaultColor: '#8B5CF6' },
  credit: { label: '信用卡 / 花呗', group: 'liability', icon: 'credit-card', defaultColor: '#DF6E5B' },
  receivable: { label: '应收款项', group: 'clearing', icon: 'arrow-down-left', defaultColor: '#14B8A6' },
  payable: { label: '应付款项', group: 'clearing', icon: 'arrow-up-right', defaultColor: '#F59E0B' },
};

export const AVATAR_COLORS = [
  '#3B74F6',
  '#52BC6C',
  '#DF6E5B',
  '#F5A623',
  '#8B74E8',
  '#E87A90',
  '#38BDF8',
  '#45B8A6',
  '#6366F1',
  '#F97316',
];

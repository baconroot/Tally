import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Close, Delete, Edit, Left, Plus, Search } from '@icon-park/react';
import type { Category } from '@shared/types';
import { api } from '@client/lib/api';
import { ICOST_EMOJI_GROUPS } from '@client/lib/emojiCatalog';
import { DynamicIcon, ICON_LIBRARY_GROUPS } from '@client/lib/icons';
import { useOrg } from '@client/contexts/OrgContext';
import { useToast } from './Toast';

const SYSTEM_COLOR: Record<'expense' | 'income', string> = {
  expense: '#DF6E5B',
  income: '#2EC04F',
};

const PALETTE_SWATCHES = [
  '#F98B2A',
  '#F8C93A',
  '#48A4EC',
  '#007DFF',
  '#4A5BD6',
  '#E83E63',
  '#B374E3',
  '#9C7E59',
  '#546170',
  '#8A8A8E',
  '#DCA5A2',
];

/**
 * Crisp vertically-centered disclosure triangle (replaces misaligned Unicode ▸)
 */
/**
 * Soft rounded disclosure triangle matching real iCost's clear, friendly 9px caret
 */
function DisclosureTriangle({ expanded }: { expanded: boolean }) {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-[#8E8E93]">
      <svg
        width="9"
        height="9"
        viewBox="0 0 10 10"
        fill="currentColor"
        className={`block transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
      >
        <path
          d="M2.6 1.55C2.15 1.28 1.6 1.6 1.6 2.12V7.88C1.6 8.4 2.15 8.72 2.6 8.45L7.85 5.57C8.32 5.31 8.32 4.69 7.85 4.43L2.6 1.55Z"
        />
      </svg>
    </span>
  );
}

/**
 * Exact iCost 20px outlined blue "..." circle with mathematically centered 3 dots
 */
function OutlinedDotsIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" className="block">
      <circle cx="10" cy="10" r="8.6" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="6.6" cy="10" r="1.05" fill="currentColor" />
      <circle cx="10" cy="10" r="1.05" fill="currentColor" />
      <circle cx="13.4" cy="10" r="1.05" fill="currentColor" />
    </svg>
  );
}

/**
 * Reusable Category Action Popover ("..." circle button on each row in iCost's 分类管理)
 */
function CategoryRowMenu({
  category,
  onAddSub,
  onEdit,
  onArchive,
}: {
  category: Category;
  onAddSub?: () => void;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });

  useEffect(() => {
    if (!open) return;
    const update = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      setPos({ top: r.bottom + 6, right: Math.max(12, window.innerWidth - r.right) });
    };
    update();
    const onOutside = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        btnRef.current &&
        !btnRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('scroll', update, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={`管理 ${category.name}`}
        onClick={() => setOpen((v) => !v)}
        className="pressable inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[var(--accent)] hover:bg-[var(--accent-soft)]"
      >
        <OutlinedDotsIcon />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{ position: 'fixed', top: pos.top, right: pos.right }}
            className="modal-pop z-[140] w-[144px] overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.16)]"
          >
            {onAddSub && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAddSub();
                }}
                className="hover-row flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] font-medium text-[var(--ink)]"
              >
                <Plus theme="outline" size="14" fill="var(--accent)" strokeWidth={3.5} />
                添加二级分类
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onEdit();
              }}
              className="hover-row flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] font-medium text-[var(--ink)]"
            >
              <Edit theme="outline" size="14" fill="var(--accent)" strokeWidth={3.4} />
              编辑分类
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onArchive();
              }}
              className="hover-row flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] font-medium text-[var(--icost-coral-bright)]"
            >
              <Delete theme="outline" size="14" strokeWidth={3.4} />
              删除分类
            </button>
          </div>,
          document.body
        )}
    </>
  );
}

/**
 * Exact 1-to-1 Replica of iCost's "分类管理" List Body WITH expandable 二级分类 drawers!
 * (Matches Image 2 pixel-for-pixel: click row -> expands soft gray card with sub-icons + '+ 添加'!)
 */
export function CategoryListBody({
  catType,
  categories,
  isAdmin,
  onAddSub,
  onEdit,
  onArchive,
  onRestore,
}: {
  catType: 'expense' | 'income';
  categories: Category[];
  isAdmin: boolean;
  onAddSub: (parent: Category) => void;
  onEdit: (cat: Category, parent?: Category | null) => void;
  onArchive: (cat: Category) => void;
  onRestore: (cat: Category) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const parents = useMemo(
    () => categories.filter((c) => c.type === catType && !c.is_archived && !c.parent_id),
    [categories, catType]
  );

  const subMap = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of categories) {
      if (c.type === catType && !c.is_archived && c.parent_id) {
        const list = map.get(c.parent_id) || [];
        list.push(c);
        map.set(c.parent_id, list);
      }
    }
    return map;
  }, [categories, catType]);

  const archived = useMemo(
    () => categories.filter((c) => c.type === catType && Boolean(c.is_archived)),
    [categories, catType]
  );

  return (
    <div className="space-y-3">
      <div className="icost-card overflow-hidden">
        {parents.length === 0 ? (
          <div className="py-12 text-center text-[13.5px] text-[var(--ink-3)]">暂无分类</div>
        ) : (
          parents.map((cat, idx) => {
            const isExpanded = expandedId === cat.id;
            const subs = subMap.get(cat.id) || [];
            return (
              <div
                key={cat.id}
                className={
                  idx > 0
                    ? 'relative before:pointer-events-none before:absolute before:top-0 before:right-4 before:left-[38px] before:h-px before:bg-[var(--border)]'
                    : ''
                }
              >
                {/* Parent Category Row — exact iCost close-up match (9px rounded triangle, 36px circle + sub-badge, 15.5px label) */}
                <div
                  onClick={() => setExpandedId((prev) => (prev === cat.id ? null : cat.id))}
                  className="hover-row flex cursor-pointer items-center justify-between px-4 py-3 transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <DisclosureTriangle expanded={isExpanded} />
                    <span className="relative flex h-[36px] w-[36px] shrink-0 items-center justify-center">
                      <span
                        className="flex h-full w-full items-center justify-center rounded-full text-white"
                        style={{ backgroundColor: cat.color || SYSTEM_COLOR[catType] }}
                      >
                        <DynamicIcon
                          name={cat.icon}
                          className="h-[19px] w-[19px]"
                          strokeWidth={2.5}
                          colorAccent={cat.color || SYSTEM_COLOR[catType]}
                        />
                      </span>
                      {subs.length > 0 && (
                        <span className="absolute -right-[2px] -bottom-[2px] flex h-[14px] w-[14px] items-center justify-center rounded-full border-[1.5px] border-[var(--surface)] bg-[#68686E] text-white">
                          <svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor">
                            <circle cx="2.2" cy="5" r="0.95" />
                            <circle cx="5" cy="5" r="0.95" />
                            <circle cx="7.8" cy="5" r="0.95" />
                          </svg>
                        </span>
                      )}
                    </span>
                    <span className="ml-1 truncate text-[15.5px] font-normal text-[var(--ink)]">
                      {cat.name}
                    </span>
                  </div>

                  {isAdmin && (
                    <div onClick={(e) => e.stopPropagation()} className="flex items-center">
                      <CategoryRowMenu
                        category={cat}
                        onAddSub={() => onAddSub(cat)}
                        onEdit={() => onEdit(cat, null)}
                        onArchive={() => onArchive(cat)}
                      />
                    </div>
                  )}
                </div>

                {/* Expanded Subcategory Drawer — exact iCost 7-column evenly spaced grid, 32px circles, 13px crisp labels */}
                {isExpanded && (
                  <div className="px-3.5 pt-0.5 pb-3.5">
                    <div className="grid grid-cols-4 gap-y-4 rounded-[14px] bg-[var(--surface-2)] px-3 py-4 sm:grid-cols-7">
                      {subs.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => isAdmin && onEdit(sub, cat)}
                          className="pressable flex flex-col items-center"
                        >
                          <span
                            className="flex h-[32px] w-[32px] items-center justify-center rounded-full text-white"
                            style={{ backgroundColor: sub.color || cat.color || SYSTEM_COLOR[catType] }}
                          >
                            <DynamicIcon
                              name={sub.icon}
                              className="h-[17px] w-[17px]"
                              strokeWidth={2.5}
                              colorAccent={sub.color || cat.color || SYSTEM_COLOR[catType]}
                            />
                          </span>
                          <span className="mt-2 max-w-[68px] truncate text-[13px] font-normal text-[var(--ink)]">
                            {sub.name}
                          </span>
                        </button>
                      ))}

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => onAddSub(cat)}
                          className="pressable flex flex-col items-center"
                        >
                          <span className="flex h-[32px] w-[32px] items-center justify-center rounded-full bg-[#CCCCCC] text-white hover:bg-[#B8B8BE] dark:bg-[#48484D]">
                            <Plus theme="outline" size="16" strokeWidth={2.9} />
                          </span>
                          <span className="mt-2 text-[13px] font-normal text-[var(--ink)]">添加</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {isAdmin && archived.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            className="px-1 text-[12.5px] font-medium text-[var(--ink-3)] hover:text-[var(--ink-2)]"
          >
            {showHidden ? '收起已删除分类' : `已删除分类 (${archived.length})`}
          </button>

          {showHidden && (
            <div className="icost-card icost-inset-list-avatar overflow-hidden">
              {archived.map((cat) => (
                <div key={cat.id} className="flex items-center justify-between px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-3 opacity-60">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
                      style={{ backgroundColor: cat.color || SYSTEM_COLOR[catType] }}
                    >
                      <DynamicIcon name={cat.icon} className="h-[16px] w-[16px]" strokeWidth={2.4} />
                    </span>
                    <span className="truncate text-[14px] text-[var(--ink)]">{cat.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestore(cat)}
                    className="pressable rounded-[8px] bg-[var(--accent-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--accent)]"
                  >
                    恢复
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Exact 1-to-1 Replica of iCost's "添加支出类型 / 添加收入类型 / 添加二级分类 / 编辑分类"
 * Fixes color-swatch clipping, aligns thin linear icons, and uses the exact 15 iCost Emoji categories!
 */
export function CategoryEditorPanel({
  catType,
  parentCategory = null,
  editingCategory,
  onBack,
  onSaved,
}: {
  catType: 'expense' | 'income';
  parentCategory?: Category | null;
  editingCategory: Category | null;
  onBack: () => void;
  onSaved: (saved?: Category) => void;
}) {
  const { activeOrgId, refetchOrg } = useOrg();
  const { toast } = useToast();
  const colorInputRef = useRef<HTMLInputElement>(null);

  const systemColor = parentCategory?.color || SYSTEM_COLOR[catType];

  const [name, setName] = useState(editingCategory?.name || '');
  const [autoLabel, setAutoLabel] = useState<string>('');
  const [color, setColor] = useState(editingCategory?.color || systemColor);
  const [iconValue, setIconValue] = useState(
    editingCategory?.icon || (catType === 'income' ? 'paper-money' : 'rice')
  );
  const [iconTab, setIconTab] = useState<'linear' | 'emoji' | 'color'>(() => {
    const ic = editingCategory?.icon || '';
    if (ic.startsWith('emoji:')) return 'emoji';
    if (ic.startsWith('color:')) return 'color';
    return 'linear';
  });
  const [activeIconGroupId, setActiveIconGroupId] = useState(
    catType === 'income' ? 'finance' : 'food'
  );
  const [activeEmojiGroupId, setActiveEmojiGroupId] = useState(
    catType === 'income' ? 'finance' : 'food'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (editingCategory) {
      setName(editingCategory.name);
      setColor(editingCategory.color || systemColor);
      setIconValue(editingCategory.icon || 'tag');
      setAutoLabel('');
      if (editingCategory.icon.startsWith('emoji:')) setIconTab('emoji');
      else if (editingCategory.icon.startsWith('color:')) setIconTab('color');
      else setIconTab('linear');
    } else {
      const defIcon = catType === 'income' ? 'paper-money' : 'rice';
      setName('');
      setAutoLabel('');
      setColor(systemColor);
      setIconValue(defIcon);
      setIconTab('linear');
      setActiveIconGroupId(catType === 'income' ? 'finance' : 'food');
      setActiveEmojiGroupId(catType === 'income' ? 'finance' : 'food');
    }
  }, [editingCategory, catType, systemColor]);

  const activeIconGroup = useMemo(
    () => ICON_LIBRARY_GROUPS.find((g) => g.id === activeIconGroupId) || ICON_LIBRARY_GROUPS[0],
    [activeIconGroupId]
  );

  const activeEmojiGroup = useMemo(
    () => ICOST_EMOJI_GROUPS.find((g) => g.id === activeEmojiGroupId) || ICOST_EMOJI_GROUPS[0],
    [activeEmojiGroupId]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    if (iconTab === 'emoji') {
      return ICOST_EMOJI_GROUPS.flatMap((g) =>
        g.items.filter(
          (e) => e.label.toLowerCase().includes(q) || g.label.toLowerCase().includes(q)
        )
      );
    }
    return ICON_LIBRARY_GROUPS.flatMap((g) =>
      g.items
        .filter(
          (it) =>
            it.label.toLowerCase().includes(q) ||
            it.key.toLowerCase().includes(q) ||
            g.label.toLowerCase().includes(q)
        )
        .map((it) => ({ ...it, groupAccent: g.accent }))
    );
  }, [searchQuery, iconTab]);

  const pickIcon = (nextVal: string, label: string) => {
    setIconValue(nextVal);
    if (!editingCategory && (!name.trim() || name.trim() === autoLabel)) {
      setName(label);
      setAutoLabel(label);
    }
  };

  const handleSave = async () => {
    if (!activeOrgId) return;
    const finalName = name.trim();
    if (!finalName) {
      toast('请输入分类名称', 'error');
      return;
    }
    setSaving(true);
    try {
      let saved: Category | undefined;
      if (editingCategory) {
        const res = await api.patch<{ category?: Category }>(
          `/api/orgs/${activeOrgId}/categories/${editingCategory.id}`,
          {
            name: finalName,
            icon: iconValue,
            color,
          }
        );
        saved = res.category;
        toast('分类已更新', 'success');
      } else {
        const res = await api.post<{ category?: Category }>(`/api/orgs/${activeOrgId}/categories`, {
          type: catType,
          name: finalName,
          icon: iconValue,
          color,
          parent_id: parentCategory?.id ?? null,
        });
        saved = res.category;
        toast(parentCategory ? '已添加二级分类' : '已添加分类', 'success');
      }
      await refetchOrg();
      onSaved(saved);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!activeOrgId || !editingCategory) return;
    setSaving(true);
    try {
      await api.patch(`/api/orgs/${activeOrgId}/categories/${editingCategory.id}`, {
        is_archived: 1,
      });
      await refetchOrg();
      toast(`已删除「${editingCategory.name}」`, 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const title = editingCategory
    ? parentCategory
      ? `编辑「${parentCategory.name}」二级分类`
      : '编辑分类'
    : parentCategory
      ? `添加「${parentCategory.name}」二级分类`
      : catType === 'expense'
        ? '添加支出类型'
        : '添加收入类型';

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Bar: Left White Circle '<' | Center Title | Right Solid Blue Circle '✓' */}
      <div className="grid shrink-0 grid-cols-[44px_1fr_auto] items-center gap-2 px-4 pt-3.5 pb-2.5">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          className="pressable flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
        >
          <Left theme="outline" size="16" strokeWidth={3.2} />
        </button>

        <h2 className="truncate text-center text-[15px] font-semibold text-[var(--ink)]">
          {title}
        </h2>

        <div className="flex items-center justify-end gap-2">
          {editingCategory && (
            <button
              type="button"
              disabled={saving}
              onClick={handleDeleteCurrent}
              title="删除该分类"
              className="pressable flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[var(--surface)] text-[var(--icost-coral-bright)] shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
            >
              <Delete theme="outline" size="15" strokeWidth={3.2} />
            </button>
          )}
          <button
            type="button"
            disabled={saving || !name.trim()}
            onClick={handleSave}
            aria-label="保存"
            className="pressable flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-[0_2px_8px_rgba(0,125,255,0.28)] disabled:opacity-45"
          >
            <Check theme="outline" size="17" strokeWidth={3.6} />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-4 pb-4">
        {/* Card 1: Preview Square + Name Input */}
        <div className="icost-card flex shrink-0 items-center gap-3 p-2.5">
          <span
            className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] text-white transition-colors"
            style={{ backgroundColor: color }}
          >
            <DynamicIcon
              name={iconValue}
              className="h-[20px] w-[20px]"
              strokeWidth={2.6}
              colorAccent={color}
            />
          </span>
          <input
            autoFocus={!editingCategory}
            maxLength={24}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSave();
              }
            }}
            placeholder={
              parentCategory
                ? `输入「${parentCategory.name}」子分类名称`
                : catType === 'income'
                  ? '输入收入分类名（如：绩效）'
                  : '输入支出分类名（如：奶茶）'
            }
            className="h-[38px] w-full rounded-[9px] bg-[var(--surface-2)] px-3.5 text-[14.5px] font-normal text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
          />
        </div>

        {/* Card 2: Unclipped Color Palette Row */}
        <div className="icost-card shrink-0 px-4 pt-5 pb-3">
          <div className="flex items-center justify-between gap-1.5">
            {/* Custom Rainbow Color Wheel */}
            <button
              type="button"
              title="自定义配色"
              onClick={() => colorInputRef.current?.click()}
              className="pressable relative h-[28px] w-[28px] shrink-0 rounded-full sm:h-[30px] sm:w-[30px]"
              style={{
                background:
                  'conic-gradient(#FF3B30, #FF9500, #FFCC00, #34C759, #007AFF, #5856D6, #AF52DE, #FF2D55, #FF3B30)',
              }}
            >
              <input
                ref={colorInputRef}
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="sr-only"
              />
            </button>

            {/* System Color Circle */}
            {(() => {
              const selected = color.toLowerCase() === systemColor.toLowerCase();
              return (
                <button
                  type="button"
                  onClick={() => setColor(systemColor)}
                  className="pressable relative flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full p-[2.5px] sm:h-[30px] sm:w-[30px]"
                  style={{
                    border: selected ? `2px solid ${systemColor}` : '2px solid transparent',
                    backgroundColor: selected ? 'var(--surface)' : 'transparent',
                  }}
                >
                  <span className="pointer-events-none absolute -top-[16px] left-1/2 -translate-x-1/2 whitespace-nowrap text-[9.5px] font-normal text-[var(--ink-3)]">
                    系统配色
                  </span>
                  <span
                    className="block h-full w-full rounded-full"
                    style={{ backgroundColor: systemColor }}
                  />
                </button>
              );
            })()}

            {/* 11 Crisp Preset Swatches */}
            {PALETTE_SWATCHES.map((sw) => {
              const selected = color.toLowerCase() === sw.toLowerCase();
              return (
                <button
                  key={sw}
                  type="button"
                  onClick={() => setColor(sw)}
                  className="pressable flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full p-[2.5px] sm:h-[30px] sm:w-[30px]"
                  style={{
                    border: selected ? `2px solid ${sw}` : '2px solid transparent',
                    backgroundColor: selected ? 'var(--surface)' : 'transparent',
                  }}
                >
                  <span
                    className="block h-full w-full rounded-full"
                    style={{ backgroundColor: sw }}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Card 3: 3-Mode Tab (线性图标 | Emoji | 彩色图标) + Search + Aligned Rail & 6-Col Grid */}
        <div className="icost-card flex min-h-0 flex-1 flex-col overflow-hidden p-3.5">
          {/* 3-Tab Switch */}
          <div className="icost-seg mb-2.5 grid shrink-0 grid-cols-3 text-[12.5px]">
            {(
              [
                { id: 'linear', label: '线性图标' },
                { id: 'emoji', label: 'Emoji' },
                { id: 'color', label: '彩色图标' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setIconTab(t.id)}
                className={`pressable py-1.5 ${
                  iconTab === t.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Keyword Search Input */}
          <div className="mb-3 flex shrink-0 items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-2">
            <Search theme="outline" size="14" fill="var(--ink-3)" strokeWidth={3.2} />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="输入关键词"
              className="w-full bg-transparent text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[var(--ink-3)]"
              >
                <Close theme="outline" size="12" strokeWidth={3.4} />
              </button>
            )}
          </div>

          {/* Left Category Pill Rail + Right 6-Col Icon Grid */}
          <div className="flex min-h-[230px] flex-1 gap-3 overflow-hidden">
            {/* Left Vertical Category Rail (Switches automatically between 16 Icon Groups & 15 iCost Emoji Groups!) */}
            {!searchQuery.trim() && (
              <div className="no-scrollbar flex w-[54px] shrink-0 flex-col gap-1.5 overflow-y-auto pt-0.5 pb-2">
                {iconTab === 'emoji'
                  ? ICOST_EMOJI_GROUPS.map((g) => {
                      const active = g.id === activeEmojiGroup.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setActiveEmojiGroupId(g.id)}
                          className={`pressable w-full shrink-0 rounded-[8px] py-[5px] text-center text-[12px] transition-colors ${
                            active
                              ? 'bg-[var(--accent)] font-medium text-white'
                              : 'bg-[var(--surface-2)] font-normal text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {g.label}
                        </button>
                      );
                    })
                  : ICON_LIBRARY_GROUPS.map((g) => {
                      const active = g.id === activeIconGroup.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setActiveIconGroupId(g.id)}
                          className={`pressable w-full shrink-0 rounded-[8px] py-[5px] text-center text-[12px] transition-colors ${
                            active
                              ? 'bg-[var(--accent)] font-medium text-white'
                              : 'bg-[var(--surface-2)] font-normal text-[var(--ink-2)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {g.label}
                        </button>
                      );
                    })}
              </div>
            )}

            {/* Right 6-Column Icon / Emoji Grid */}
            <div className="sheet-scroll flex-1 pt-0.5 pr-1 pb-2">
              {iconTab === 'emoji' ? (
                (() => {
                  const list =
                    (searchResults as Array<{ emoji: string; label: string }> | null) ??
                    activeEmojiGroup.items;
                  if (list.length === 0) {
                    return (
                      <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">
                        未找到匹配 Emoji
                      </div>
                    );
                  }
                  return (
                    <div className="grid grid-cols-4 gap-x-2 gap-y-3.5 sm:grid-cols-6">
                      {list.map((item) => {
                        const val = `emoji:${item.emoji}`;
                        const active = iconValue === val;
                        return (
                          <button
                            key={`${item.emoji}-${item.label}`}
                            type="button"
                            onClick={() => pickIcon(val, item.label)}
                            className="pressable flex flex-col items-center gap-1"
                          >
                            <span
                              className="flex h-[38px] w-[38px] items-center justify-center rounded-full text-[21px] leading-none transition-all"
                              style={
                                active
                                  ? {
                                      backgroundColor: `${color}22`,
                                      boxShadow: `inset 0 0 0 2px ${color}`,
                                    }
                                  : { backgroundColor: 'var(--surface-2)' }
                              }
                            >
                              {item.emoji}
                            </span>
                            <span
                              className={`max-w-full truncate text-[11px] ${
                                active ? 'font-medium text-[var(--accent)]' : 'text-[var(--ink-2)]'
                              }`}
                            >
                              {item.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()
              ) : (
                (() => {
                  const list =
                    (searchResults as Array<{ key: string; label: string; groupAccent?: string }> | null) ??
                    activeIconGroup.items.map((it) => ({
                      ...it,
                      groupAccent: activeIconGroup.accent,
                    }));
                  if (list.length === 0) {
                    return (
                      <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">
                        未找到匹配图标
                      </div>
                    );
                  }
                  return (
                    <div className="grid grid-cols-4 gap-x-2 gap-y-3.5 sm:grid-cols-6">
                      {list.map((item) => {
                        const val = iconTab === 'color' ? `color:${item.key}` : item.key;
                        const active = iconValue === val;
                        const accent = item.groupAccent || activeIconGroup.accent;
                        return (
                          <button
                            key={`${val}-${item.label}`}
                            type="button"
                            onClick={() => pickIcon(val, item.label)}
                            className="pressable flex flex-col items-center gap-1"
                          >
                            <span
                              className="flex h-[38px] w-[38px] items-center justify-center rounded-full transition-colors"
                              style={
                                active
                                  ? { backgroundColor: color, color: '#ffffff' }
                                  : iconTab === 'color'
                                    ? { backgroundColor: 'var(--surface-2)', color: accent }
                                    : { backgroundColor: 'var(--surface-2)', color: '#48484D' }
                              }
                            >
                              <DynamicIcon
                                name={val}
                                className="h-[18px] w-[18px]"
                                strokeWidth={active ? 2.6 : 2.1}
                                colorAccent={active ? '#ffffff' : accent}
                              />
                            </span>
                            <span
                              className={`max-w-full truncate text-[11px] ${
                                active ? 'font-medium text-[var(--accent)]' : 'text-[var(--ink-2)]'
                              }`}
                            >
                              {item.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Floating iCost "分类管理" Modal opened directly from 记一笔's "设置" tile!
 * Supports 1st-level categories + expandable 2nd-level subcategories + '+' / '编辑' views!
 */
export function CategoryManagerModal({
  open,
  initialType = 'expense',
  onClose,
}: {
  open: boolean;
  initialType?: 'expense' | 'income';
  onClose: () => void;
}) {
  const { org, activeOrgId, categories, refetchOrg } = useOrg();
  const { toast } = useToast();

  const catType: 'expense' | 'income' = initialType;
  const [view, setView] = useState<'list' | 'editor'>('list');
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [parentCategory, setParentCategory] = useState<Category | null>(null);

  const isAdmin = org?.role === 'owner' || org?.role === 'admin';

  useEffect(() => {
    if (open) {
      setView('list');
      setEditingCategory(null);
      setParentCategory(null);
    }
  }, [open, initialType]);

  if (!open) return null;

  const handleArchive = async (cat: Category) => {
    if (!activeOrgId) return;
    try {
      await api.patch(`/api/orgs/${activeOrgId}/categories/${cat.id}`, { is_archived: 1 });
      await refetchOrg();
      toast(`已删除「${cat.name}」`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleRestore = async (cat: Category) => {
    if (!activeOrgId) return;
    try {
      await api.patch(`/api/orgs/${activeOrgId}/categories/${cat.id}`, { is_archived: 0 });
      await refetchOrg();
      toast(`已恢复「${cat.name}」`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-black/34 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex h-[86dvh] max-h-[700px] w-full max-w-[640px] flex-col overflow-hidden rounded-t-[24px] bg-[var(--bg)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[18px]"
        onClick={(e) => e.stopPropagation()}
      >
        {view === 'list' ? (
          <>
            {/* Top Bar matching real iCost: Left White '<' | Pure Centered '分类管理' | Right White '+' */}
            <div className="grid shrink-0 grid-cols-[44px_1fr_44px] items-center px-4 pt-3.5 pb-3">
              <button
                type="button"
                onClick={onClose}
                aria-label="返回"
                className="pressable flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
              >
                <Left theme="outline" size="16" strokeWidth={3.2} />
              </button>

              <h2 className="text-center text-[15.5px] font-semibold text-[var(--ink)]">分类管理</h2>

              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCategory(null);
                    setParentCategory(null);
                    setView('editor');
                  }}
                  aria-label="添加分类"
                  className="pressable ml-auto flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_4px_rgba(0,0,0,0.06)] hover:text-[var(--accent)]"
                >
                  <Plus theme="outline" size="17" strokeWidth={3.2} />
                </button>
              ) : (
                <div />
              )}
            </div>

            {/* Category List with Expandable Subcategories matching Image 2 */}
            <div className="sheet-scroll flex-1 px-4 pb-5">
              <CategoryListBody
                catType={catType}
                categories={categories}
                isAdmin={isAdmin}
                onAddSub={(parent) => {
                  setEditingCategory(null);
                  setParentCategory(parent);
                  setView('editor');
                }}
                onEdit={(cat, parent) => {
                  setEditingCategory(cat);
                  setParentCategory(parent ?? null);
                  setView('editor');
                }}
                onArchive={handleArchive}
                onRestore={handleRestore}
              />
            </div>
          </>
        ) : (
          <CategoryEditorPanel
            catType={catType}
            parentCategory={parentCategory}
            editingCategory={editingCategory}
            onBack={() => {
              setView('list');
              setEditingCategory(null);
              setParentCategory(null);
            }}
            onSaved={() => {
              setView('list');
              setEditingCategory(null);
              setParentCategory(null);
            }}
          />
        )}
      </div>
    </div>,
    document.body
  );
}

/**
 * Standalone Editor Modal (opened from SettingsPage -> 分类管理 '+' or '添加二级分类' or '编辑')
 */
export function CategoryEditorModal({
  open,
  catType,
  parentCategory = null,
  editingCategory,
  onClose,
}: {
  open: boolean;
  catType: 'expense' | 'income';
  parentCategory?: Category | null;
  editingCategory: Category | null;
  onClose: () => void;
}) {
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-black/34 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex h-[86dvh] max-h-[700px] w-full max-w-[640px] flex-col overflow-hidden rounded-t-[24px] bg-[var(--bg)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[18px]"
        onClick={(e) => e.stopPropagation()}
      >
        <CategoryEditorPanel
          catType={catType}
          parentCategory={parentCategory}
          editingCategory={editingCategory}
          onBack={onClose}
          onSaved={onClose}
        />
      </div>
    </div>,
    document.body
  );
}

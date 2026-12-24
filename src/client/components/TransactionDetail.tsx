import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Close, Delete, Edit, Link, Return } from '@icon-park/react';
import type { Transaction } from '@shared/types';
import { api } from '@client/lib/api';
import { formatMoney } from '@client/lib/format';
import { DynamicIcon } from '@client/lib/icons';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { useToast } from './Toast';

interface TransactionDetailProps {
  tx: Transaction | null;
  onClose: () => void;
  onEdit: (tx: Transaction) => void;
  onRefund: (tx: Transaction) => void;
}

export function TransactionDetail({
  tx,
  onClose,
  onEdit,
  onRefund,
}: TransactionDetailProps) {
  const { user } = useAuth();
  const { org, isPersonal, activeOrgId, categories, accounts, ledgers, members } = useOrg();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState(false);

  if (!tx || !org) return null;

  const category = categories.find((c) => c.id === tx.category_id);
  const account = accounts.find((a) => a.id === tx.account_id);
  const toAccount = accounts.find((a) => a.id === tx.to_account_id);
  const ledger = ledgers.find((l) => l.id === tx.ledger_id);
  const payer = members.find((m) => m.user_id === tx.payer_user_id);
  const recorder = members.find((m) => m.user_id === tx.recorded_by);
  const settleTo = members.find((m) => m.user_id === tx.settlement_to_user_id);

  const canModify =
    org.role === 'owner' ||
    org.role === 'admin' ||
    (org.role === 'member' && tx.recorded_by === user?.id);

  const handleDelete = async () => {
    if (!activeOrgId) return;
    setDeleting(true);
    try {
      await api.delete(`/api/orgs/${activeOrgId}/transactions/${tx.id}`);
      queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['clearing', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['bootstrap', activeOrgId] });
      toast('已移入回收站', 'success');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const titleText =
    tx.type === 'transfer'
      ? '转账'
      : tx.type === 'refund'
        ? `退款 · ${category?.name || ''}`
        : tx.type === 'reimbursement_payout'
          ? '报销核销打款'
          : tx.type === 'debt_settlement'
            ? 'AA 平账'
            : category?.name || '未分类';

  const fundingLabel =
    tx.funding_source === 'member_advance'
      ? tx.reimbursement_status === 'reimbursed'
        ? '垫付 · 已报销'
        : '垫付 · 待报销'
      : tx.funding_source === 'member_split'
        ? '多人分摊'
        : isPersonal
          ? '普通账户'
          : '公账账户';

  const iconBg =
    tx.type === 'income' || tx.type === 'refund'
      ? '#52BC6C'
      : tx.type === 'transfer'
        ? '#3B74F6'
        : category?.color || '#DF6E5B';

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end justify-end bg-black/28 backdrop-blur-[2px] md:items-stretch"
      onClick={onClose}
    >
      <div
        className="drawer-up md:drawer-right flex max-h-[88dvh] w-full flex-col rounded-t-[22px] bg-[var(--bg)] shadow-2xl md:h-full md:max-h-none md:max-w-[390px] md:rounded-none md:border-l md:border-[var(--border)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <span className="text-[15px] font-semibold">账单详情</span>
          <button
            type="button"
            onClick={onClose}
            className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-2)]"
          >
            <Close theme="outline" size="14" strokeWidth={3.5} />
          </button>
        </div>

        <div className="sheet-scroll flex-1 space-y-3 p-4">
          <div className="icost-card flex flex-col items-center px-4 py-6 text-center">
            <span
              className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-full text-white"
              style={{ backgroundColor: iconBg }}
            >
              <DynamicIcon
                name={
                  category?.icon ||
                  (tx.type === 'transfer'
                    ? 'arrow-up-right'
                    : tx.type === 'refund'
                      ? 'arrow-down-left'
                      : 'wallet')
                }
                className="h-6 w-6"
              />
            </span>
            <div className="text-[14px] font-medium text-[var(--ink-2)]">{titleText}</div>
            <div
              className={`num mt-1 text-[32px] font-bold tracking-tight ${
                tx.type === 'income' || tx.type === 'refund'
                  ? 'text-[var(--icost-green)]'
                  : 'text-[var(--ink)]'
              }`}
            >
              {tx.type === 'expense' ? '-' : tx.type === 'income' || tx.type === 'refund' ? '+' : ''}
              {formatMoney(tx.amount_cents, tx.currency)}
            </div>
            {tx.currency !== org.base_currency && (
              <div className="num mt-1 text-[12px] text-[var(--ink-3)]">
                折合 {formatMoney(tx.base_amount_cents, org.base_currency)} · 汇率 {tx.exchange_rate}
              </div>
            )}
            {(tx.refunded_base_cents || 0) > 0 && (
              <div className="num mt-2 rounded-full bg-[#52BC6C]/15 px-2.5 py-0.5 text-[12px] font-medium text-[var(--icost-green)]">
                已退款 {formatMoney(tx.refunded_base_cents || 0, org.base_currency)}
              </div>
            )}
          </div>

          <div className="icost-card divide-y divide-[var(--border)] overflow-hidden text-[14px]">
            <Row label="时间" value={tx.occurred_at.replace('T', ' ').slice(0, 16)} mono />
            {ledger && <Row label="账本" value={ledger.name} />}
            <Row label="方式" value={fundingLabel} />
            {tx.type === 'transfer' ? (
              <Row label="账户" value={`${account?.name || '-'} → ${toAccount?.name || '-'}`} />
            ) : (
              account && <Row label="账户" value={account.name} />
            )}
            {!isPersonal && payer && (
              <Row
                label={tx.type === 'debt_settlement' ? '付款方' : '经手人'}
                value={payer.nickname || payer.name}
              />
            )}
            {settleTo && <Row label="收款方" value={settleTo.nickname || settleTo.name} />}
            {!isPersonal && recorder && <Row label="记录人" value={recorder.nickname || recorder.name} />}
            {tx.tags && tx.tags.length > 0 && <Row label="标签" value={tx.tags.map((t) => `#${t}`).join(' ')} />}
            {tx.note && <Row label="备注" value={tx.note} />}
          </div>

          {tx.splits && tx.splits.length > 0 && (
            <div className="icost-card overflow-hidden">
              <div className="border-b border-[var(--border)] px-3.5 py-2.5 text-[12px] font-semibold text-[var(--ink-2)]">
                分摊明细
              </div>
              <div className="divide-y divide-[var(--border)]">
                {tx.splits.map((sp) => (
                  <div key={sp.id} className="flex items-center justify-between px-3.5 py-2.5 text-[14px]">
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
                        style={{ backgroundColor: sp.user_avatar_color || '#64748B' }}
                      >
                        {(sp.user_name || '?').slice(0, 1)}
                      </span>
                      <span>{sp.user_name || sp.user_id}</span>
                    </div>
                    <span className="num font-semibold">
                      {formatMoney(sp.amount_cents, tx.currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tx.attachments && tx.attachments.length > 0 && (
            <div className="icost-card p-3">
              <div className="mb-2 text-[12px] font-semibold text-[var(--ink-2)]">票据</div>
              <div className="grid grid-cols-3 gap-2">
                {tx.attachments.map((att) => {
                  const url = `/api/orgs/${activeOrgId}/attachments/${encodeURIComponent(att.key)}`;
                  const isImage = att.contentType.startsWith('image/');
                  return (
                    <a
                      key={att.key}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="group relative flex aspect-square items-center justify-center overflow-hidden rounded-[10px] bg-[var(--surface-2)]"
                    >
                      {isImage ? (
                        <img
                          src={url}
                          alt={att.name}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-1 p-2 text-[11px] text-[var(--ink-2)]">
                          <Link theme="outline" size="16" strokeWidth={3.2} />
                          <span className="truncate">{att.name}</span>
                        </div>
                      )}
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {canModify && (
          <div className="safe-bottom flex gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-4 pt-3">
            {tx.type !== 'reimbursement_payout' && tx.type !== 'debt_settlement' && (
              <button
                type="button"
                onClick={() => onEdit(tx)}
                className="pressable flex flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--accent-soft)] py-2.5 text-[14px] font-semibold text-[var(--accent)]"
              >
                <Edit theme="outline" size="15" strokeWidth={3.4} />
                编辑
              </button>
            )}
            {tx.type === 'expense' && (
              <button
                type="button"
                onClick={() => onRefund(tx)}
                className="pressable flex flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--surface-2)] py-2.5 text-[14px] font-semibold text-[var(--ink)]"
              >
                <Return theme="outline" size="15" strokeWidth={3.4} />
                退款
              </button>
            )}
            <button
              type="button"
              disabled={deleting}
              onClick={handleDelete}
              className="pressable flex items-center justify-center gap-1 rounded-[10px] bg-[var(--icost-coral)]/12 px-4 py-2.5 text-[14px] font-semibold text-[var(--icost-coral)] disabled:opacity-40"
            >
              <Delete theme="outline" size="15" strokeWidth={3.4} />
              删除
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
      <span className="shrink-0 text-[var(--ink-3)]">{label}</span>
      <span className={`text-right font-medium text-[var(--ink)] ${mono ? 'num' : ''}`}>{value}</span>
    </div>
  );
}

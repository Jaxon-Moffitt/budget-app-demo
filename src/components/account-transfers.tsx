import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { paycheckAccount, planTransfers, type AccountPosition, type AccountTransfer } from '@/domain/account-transfers';
import { accountDisplayName, compareAccounts } from '@/domain/accounts';
import { cardPayoff, type PayoffSource } from '@/domain/card-payoffs';
import { addMonths } from '@/domain/month';
import { formatCents } from '@/domain/money';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useCardActivity, useIncomeHistory } from '@/lib/analytics';
import { currentMonth, useBudget } from '@/lib/budget';
import { useAccounts } from '@/lib/queries';

/**
 * The Accounts tab's Transfers view: the bank transfers that make every
 * budget account hold what its envelopes say, after envelope moves, card
 * purchases, or spending from one account out of another account's
 * envelope. Cards are paid from the accounts their purchases' envelopes live
 * in; see `planTransfers()`.
 */
export function AccountTransfers() {
  const theme = useTheme();
  const month = currentMonth();
  const accounts = useAccounts();
  const budget = useBudget(month);
  const income = useIncomeHistory(`${addMonths(month, -4)}-01`);
  const open = useMemo(
    () => (accounts.data ?? []).filter(a => a.on_budget && !a.closed).sort(compareAccounts),
    [accounts.data],
  );
  const cards = useMemo(() => open.filter(a => a.type === 'credit'), [open]);
  const activity = useCardActivity(cards.map(c => c.id));
  const view = budget.view;

  const result = useMemo(() => {
    if (!view || !income.data || (cards.length > 0 && !activity.data)) return null;
    const ids = new Set(open.map(a => a.id));
    const linked = new Map(view.envelopes.map(e => [e.id, e.linked_account_id]));
    const accountOf = (envelopeId: string) => {
      const id = linked.get(envelopeId) ?? null;
      return id && ids.has(id) ? id : null;
    };
    const payoffs = cards.map(card => ({
      card,
      ...cardPayoff(card.id, card.ledgerBalance, (activity.data ?? []).filter(r => r.accountId === card.id), accountOf),
    }));
    const home = paycheckAccount(income.data, new Set(open.filter(a => a.type !== 'credit').map(a => a.id)));
    const plan = planTransfers({
      accounts: open.map(a => ({ id: a.id, actual: a.ledgerBalance, isCard: a.type === 'credit' })),
      envelopes: view.envelopes.map(e => ({
        id: e.id,
        balance: view.month.envelopes[e.id]?.balance ?? 0,
        linkedAccountId: e.linked_account_id,
      })),
      readyToAssign: view.month.readyToAssign,
      homeAccountId: home,
      cardSources: new Map(payoffs.map(p => [p.card.id, p.sources])),
    });
    return { plan, payoffs, home };
  }, [view, income.data, cards, activity.data, open]);

  if (accounts.isPending || budget.isPending || income.isPending || (cards.length > 0 && activity.isPending)) {
    return <ActivityIndicator style={styles.loading} />;
  }
  const failed = accounts.error ?? budget.error ?? income.error ?? activity.error;
  if (failed) return <ThemedText themeColor="danger">Couldn’t work out transfers: {failed.message}</ThemedText>;
  if (!result) return <ActivityIndicator style={styles.loading} />;

  const { plan, payoffs, home } = result;
  const names = new Map(open.map(a => [a.id, accountDisplayName(a)]));
  const nameOf = (id: string) => names.get(id) ?? 'an account';
  const envelopeNames = new Map((view?.envelopes ?? []).map(e => [e.id, e.name]));
  const warnings = payoffs.flatMap(({ card, sources }) =>
    sources.filter((s): s is Extract<PayoffSource, { kind: 'unfiled' | 'untied' }> => s.kind === 'unfiled' || s.kind === 'untied').map(s => ({ card, source: s })),
  );

  return (
    <View style={styles.list}>
      <ThemedText themeColor="textSecondary">
        Each account should hold what its envelopes hold. These transfers in your bank bring them back in line.
      </ThemedText>

      {plan.transfers.length === 0 ? (
        <ThemedText themeColor="accent">Every account holds what its envelopes say. Nothing to move.</ThemedText>
      ) : (
        <View style={[styles.card, { backgroundColor: theme.backgroundElement }]}>
          {plan.transfers.map((t, i) => (
            <TransferRow key={`${t.from}-${t.to}`} transfer={t} first={i === 0} nameOf={nameOf} envelopeNames={envelopeNames} />
          ))}
        </View>
      )}

      {warnings.map(({ card, source }) => (
        <Pressable
          key={`${card.id}-${source.kind}`}
          accessibilityRole={source.kind === 'unfiled' ? 'button' : undefined}
          disabled={source.kind !== 'unfiled'}
          onPress={() => router.navigate({ pathname: '/transactions', params: { filter: 'review' } })}
          style={({ pressed }) => [styles.warning, { backgroundColor: theme.backgroundElement }, pressed && styles.dim]}>
          <ThemedText type="small" themeColor="warning" style={styles.flex}>
            {source.kind === 'unfiled'
              ? `${formatCents(source.amount)} on ${accountDisplayName(card)} isn’t filed yet, so it’s paid from Ready to assign’s account for now. File it to pay from the right one.`
              : `${formatCents(source.amount)} on ${accountDisplayName(card)} came out of envelopes with no account (${source.envelopes
                  .map(e => envelopeNames.get(e.envelopeId) ?? 'Envelope')
                  .join(', ')}). Choose their account in each envelope’s settings.`}
          </ThemedText>
        </Pressable>
      ))}

      <ThemedText type="small" themeColor="textSecondary" style={styles.section}>
        HOW EACH ACCOUNT STANDS
      </ThemedText>
      <View style={[styles.card, { backgroundColor: theme.backgroundElement }]}>
        {plan.positions.map((p, i) => (
          <PositionRow key={p.accountId} position={p} first={i === 0} name={nameOf(p.accountId)} envelopeNames={envelopeNames} />
        ))}
      </View>

      {!home && plan.unplaced !== 0 && (
        <ThemedText type="small" themeColor="warning" style={styles.note}>
          Couldn’t tell which account your paychecks land in, so {formatCents(plan.unplaced)} of Ready to assign and
          envelopes with no account isn’t counted in any account.
        </ThemedText>
      )}
      {plan.unmatched.length > 0 && !(!home && plan.unplaced !== 0) && (
        <ThemedText type="small" themeColor="warning" style={styles.note}>
          The accounts and envelopes don’t quite add up ({plan.unmatched.map(u => `${nameOf(u.accountId)} ${formatCents(u.amount)}`).join(', ')}).
          A transaction may be dated in a future month.
        </ThemedText>
      )}
      <ThemedText type="small" themeColor="textSecondary" style={styles.note}>
        Uses the app’s transactions in each account, so a transfer drops off here once it syncs.
        {home ? ` Ready to assign and envelopes with no account count in ${nameOf(home)}, where your paychecks land.` : ''}{' '}
        An envelope’s account is set in its settings (Exact amount, target and linked account).
      </ThemedText>
    </View>
  );
}

function TransferRow({
  transfer,
  first,
  nameOf,
  envelopeNames,
}: {
  transfer: AccountTransfer;
  first: boolean;
  nameOf: (id: string) => string;
  envelopeNames: Map<string, string>;
}) {
  const theme = useTheme();
  const named = transfer.envelopes.reduce((sum, e) => sum + e.amount, 0);
  const detail = [
    ...transfer.envelopes.map(e => `${envelopeNames.get(e.envelopeId) ?? 'Envelope'} ${formatCents(e.amount)}`),
    // The rest of a card payment, or what an envelope move left uneven.
    ...(named > 0 && named < transfer.amount ? [`Other ${formatCents(transfer.amount - named)}`] : []),
  ].join(' · ');
  return (
    <View
      accessible
      accessibilityLabel={`Move ${formatCents(transfer.amount)} from ${nameOf(transfer.from)} to ${nameOf(transfer.to)}`}
      style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
      <Icon name="bank" size={20} color={theme.accent} />
      <View style={styles.flex}>
        <ThemedText style={styles.title} numberOfLines={2}>
          {nameOf(transfer.from)}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
          → {nameOf(transfer.to)}
        </ThemedText>
        {!!detail && (
          <ThemedText type="small" themeColor="textSecondary">
            {detail}
          </ThemedText>
        )}
      </View>
      <ThemedText style={styles.amount} themeColor="accent">
        {formatCents(transfer.amount)}
      </ThemedText>
    </View>
  );
}

function PositionRow({
  position: p,
  first,
  name,
  envelopeNames,
}: {
  position: AccountPosition;
  first: boolean;
  name: string;
  envelopeNames: Map<string, string>;
}) {
  const theme = useTheme();
  const status =
    p.difference === 0
      ? 'Matches its envelopes'
      : p.difference > 0
        ? `${formatCents(p.difference)} more than its envelopes`
        : `${formatCents(-p.difference)} short of its envelopes`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="See its transactions"
      onPress={() => router.push({ pathname: '/account/history', params: { id: p.accountId } })}
      style={({ pressed }) => [
        styles.row,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
        pressed && styles.dim,
      ]}>
      <View style={styles.flex}>
        <ThemedText style={styles.title} numberOfLines={2}>
          {name}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Holds {formatCents(p.actual)} · envelopes {formatCents(p.target)}
        </ThemedText>
        {(p.envelopes.length > 0 || p.includesUnassigned) && (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={3}>
            {[
              ...p.envelopes.map(e => envelopeNames.get(e.envelopeId) ?? 'Envelope'),
              ...(p.includesUnassigned ? ['Ready to assign'] : []),
            ].join(', ')}
          </ThemedText>
        )}
        <ThemedText type="small" themeColor={p.difference === 0 ? 'accent' : 'warning'}>
          {status}
        </ThemedText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: Spacing.five },
  list: { gap: Spacing.three },
  card: { borderRadius: 20, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + Spacing.one,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 4,
  },
  warning: { flexDirection: 'row', borderRadius: 16, padding: Spacing.three },
  section: { paddingHorizontal: Spacing.two, marginTop: Spacing.two, fontWeight: 700, letterSpacing: 0.5 },
  title: { fontWeight: 600 },
  amount: { fontSize: 18, fontWeight: 800, fontVariant: ['tabular-nums'] },
  note: { paddingHorizontal: Spacing.two },
  flex: { flex: 1 },
  dim: { opacity: 0.6 },
});

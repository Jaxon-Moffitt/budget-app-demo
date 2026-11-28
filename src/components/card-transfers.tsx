import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { accountDisplayName, compareAccounts } from '@/domain/accounts';
import { cardPayoff, type PayoffSource } from '@/domain/card-payoffs';
import { formatCents } from '@/domain/money';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useCardActivity } from '@/lib/analytics';
import { useAccounts, useEnvelopes } from '@/lib/queries';

/**
 * The Accounts tab's Transfers view: for each credit card with money owed,
 * which accounts should pay it and how much, so every account holds what
 * its envelopes say. Purchases are paid from the account their envelope's
 * money sits in.
 */
export function CardTransfers() {
  const theme = useTheme();
  const accounts = useAccounts();
  const envelopes = useEnvelopes();
  const cards = useMemo(
    () => (accounts.data ?? []).filter(a => a.type === 'credit' && !a.closed && a.on_budget).sort(compareAccounts),
    [accounts.data],
  );
  const activity = useCardActivity(cards.map(c => c.id));

  const payoffs = useMemo(() => {
    if (!envelopes.data || (cards.length > 0 && !activity.data)) return null;
    const linked = new Map(envelopes.data.flatMap(g => g.envelopes).map(e => [e.id, e.linked_account_id]));
    const open = new Set((accounts.data ?? []).filter(a => !a.closed).map(a => a.id));
    const accountOf = (envelopeId: string) => {
      const id = linked.get(envelopeId) ?? null;
      return id && open.has(id) ? id : null;
    };
    return cards.map(card => ({
      card,
      ...cardPayoff(
        card.id,
        card.balance,
        (activity.data ?? []).filter(r => r.accountId === card.id),
        accountOf,
      ),
    }));
  }, [cards, activity.data, envelopes.data, accounts.data]);

  if (accounts.isPending || envelopes.isPending || (cards.length > 0 && activity.isPending)) {
    return <ActivityIndicator style={styles.loading} />;
  }
  const failed = accounts.error ?? envelopes.error ?? activity.error;
  if (failed) return <ThemedText themeColor="danger">Couldn’t work out transfers: {failed.message}</ThemedText>;
  if (cards.length === 0) {
    return <ThemedText themeColor="textSecondary">No credit cards in the budget.</ThemedText>;
  }

  const names = new Map((accounts.data ?? []).map(a => [a.id, accountDisplayName(a)]));
  const envelopeNames = new Map((envelopes.data ?? []).flatMap(g => g.envelopes).map(e => [e.id, e.name]));
  const owing = (payoffs ?? []).filter(p => p.owed > 0);
  const total = owing.reduce((s, p) => s + p.owed, 0);

  return (
    <View style={styles.list}>
      <ThemedText themeColor="textSecondary">
        To keep each account holding what its envelopes say, pay each card from the accounts whose envelopes its
        purchases came out of.
      </ThemedText>
      {owing.length === 0 ? (
        <ThemedText themeColor="accent">Every card is paid off. Nothing to move.</ThemedText>
      ) : (
        owing.map(({ card, owed, sources }) => (
          <View key={card.id} style={[styles.card, { backgroundColor: theme.backgroundElement }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="See its transactions"
              onPress={() => router.push({ pathname: '/account/history', params: { id: card.id } })}
              style={({ pressed }) => [styles.head, pressed && styles.dim]}>
              <Icon name="bank" size={22} color={theme.accent} />
              <View style={styles.flex}>
                <ThemedText style={styles.cardName} numberOfLines={2}>
                  {accountDisplayName(card)}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Owed
                </ThemedText>
              </View>
              <ThemedText style={styles.owed}>{formatCents(owed)}</ThemedText>
            </Pressable>
            {sources.map(source => (
              <SourceRow
                key={source.kind === 'account' ? source.accountId : source.kind}
                source={source}
                cardName={accountDisplayName(card)}
                accountName={source.kind === 'account' ? (names.get(source.accountId) ?? 'an account') : ''}
                envelopeNames={envelopeNames}
              />
            ))}
          </View>
        ))
      )}
      {owing.length > 1 && (
        <ThemedText type="small" themeColor="textSecondary" style={styles.note}>
          {formatCents(total)} owed on cards in all.
        </ThemedText>
      )}
      <ThemedText type="small" themeColor="textSecondary" style={styles.note}>
        Worked out from each card’s balance and its newest purchases. Once a payment syncs, its amount drops off
        here. An envelope’s account is set in its settings (Exact amount, target and linked account).
      </ThemedText>
    </View>
  );
}

function SourceRow({
  source,
  cardName,
  accountName,
  envelopeNames,
}: {
  source: PayoffSource;
  cardName: string;
  accountName: string;
  envelopeNames: Map<string, string>;
}) {
  const theme = useTheme();
  const envelopes =
    'envelopes' in source
      ? source.envelopes.map(e => `${envelopeNames.get(e.envelopeId) ?? 'Envelope'} ${formatCents(e.amount)}`).join(' · ')
      : '';
  const { title, detail, color, onPress } =
    source.kind === 'account'
      ? { title: `Pay from ${accountName}`, detail: envelopes, color: 'text' as const, onPress: undefined }
      : source.kind === 'untied'
        ? {
            title: 'From envelopes with no account',
            detail: `${envelopes}. Choose their account to know where to pay from.`,
            color: 'warning' as const,
            onPress: undefined,
          }
        : source.kind === 'unfiled'
          ? {
              title: 'Purchases not filed yet',
              detail: 'File them to an envelope to know where to pay from.',
              color: 'warning' as const,
              onPress: () => router.navigate({ pathname: '/transactions', params: { filter: 'review' } }),
            }
          : {
              title: 'From before your history starts',
              detail: 'Card debt older than the transactions the app has.',
              color: 'textSecondary' as const,
              onPress: undefined,
            };
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${title}: ${formatCents(source.amount)}${source.kind === 'account' ? ` to ${cardName}` : ''}`}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderColor: theme.border }, pressed && styles.dim]}>
      <ThemedText style={[styles.arrow, { color: source.kind === 'account' ? theme.accent : theme.textSecondary }]}>→</ThemedText>
      <View style={styles.flex}>
        <ThemedText style={styles.title} themeColor={color}>
          {title}
        </ThemedText>
        {!!detail && (
          <ThemedText type="small" themeColor="textSecondary">
            {detail}
          </ThemedText>
        )}
      </View>
      <ThemedText style={styles.amount} themeColor={source.kind === 'account' ? 'accent' : 'textSecondary'}>
        {formatCents(source.amount)}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: Spacing.five },
  list: { gap: Spacing.three },
  card: { borderRadius: 20, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two + Spacing.one, padding: Spacing.three },
  cardName: { fontSize: 17, fontWeight: 700 },
  owed: { fontSize: 20, fontWeight: 800, fontVariant: ['tabular-nums'] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + Spacing.one,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  arrow: { fontSize: 18, fontWeight: 800, width: 22, textAlign: 'center' },
  title: { fontWeight: 600 },
  amount: { fontWeight: 700, fontVariant: ['tabular-nums'] },
  note: { paddingHorizontal: Spacing.two },
  flex: { flex: 1 },
  dim: { opacity: 0.6 },
});

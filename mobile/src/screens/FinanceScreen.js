import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, Modal, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFirestoreData } from '../hooks/useFirestoreData';
import { COLORS, FONTS } from '../theme';
import { AnimatedProgressBar, FadeInView } from '../components/Motion';
import { deriveLegacyExpenses } from '../../../shared/domain/migrations/cross-platform-keys';

export default function FinanceScreen() {
  const [accounts, setAccounts] = useFirestoreData('finance_accounts', [
    { id: 'acc_main', name: 'Main Wallet', accountType: 'cash', currentBalanceMinor: 150000, currency: 'INR' }
  ]);
  const [transactions, setTransactions] = useFirestoreData('finance_transactions', []);
  const [, setLegacyExpenses] = useFirestoreData('expenses', []);
  const [budgets, setBudgets] = useFirestoreData('finance_budgets', [
    { id: 'bgt_overall', name: 'Monthly Budget', limitMinor: 1000000, period: 'monthly', currency: 'INR' }
  ]);
  const [savingsGoals, setSavingsGoals] = useFirestoreData('finance_savings_goals', [
    { id: 'svg_main', title: 'Emergency Fund', targetAmountMinor: 5000000, currentAmountMinor: 1200000, currency: 'INR' }
  ]);

  const [showAddTxn, setShowAddTxn] = useState(false);
  const [txnTitle, setTxnTitle] = useState('');
  const [txnAmount, setTxnAmount] = useState('');
  const [txnType, setTxnType] = useState('expense');

  // Compute monthly totals
  const totalIncome = transactions
    .filter(t => t.type === 'income' && !t.deletedAt)
    .reduce((sum, t) => sum + (t.amountMinor || (t.amount ? t.amount * 100 : 0)), 0);

  const totalExpense = transactions
    .filter(t => t.type === 'expense' && !t.deletedAt)
    .reduce((sum, t) => sum + (t.amountMinor || (t.amount ? t.amount * 100 : 0)), 0);

  const activeBudget = budgets[0] || { limitMinor: 1000000 };
  const budgetUtilization = activeBudget.limitMinor > 0
    ? Math.min(100, Math.round((totalExpense / activeBudget.limitMinor) * 100))
    : 0;

  const handleAddTransaction = () => {
    if (!txnTitle.trim() || !txnAmount) {
      Alert.alert('Required', 'Please enter a title and amount');
      return;
    }
    const parsed = parseFloat(txnAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid positive number.');
      return;
    }
    const amtMinor = Math.round(parsed * 100);
    const newTxn = {
      id: `txn_${Date.now()}`,
      title: txnTitle.trim(),
      amountMinor: amtMinor,
      amount: parsed,
      type: txnType,
      currency: 'INR',
      transactionDate: new Date().toLocaleDateString('en-CA'),
      createdAt: new Date().toISOString()
    };

    const nextTxns = [newTxn, ...transactions];
    setTransactions(nextTxns);
    // Keep legacy 'expenses' mirrored so Budget widgets on web & mobile stay in sync
    setLegacyExpenses(deriveLegacyExpenses(nextTxns));
    setTxnTitle('');
    setTxnAmount('');
    setShowAddTxn(false);
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Finance Workspace</Text>
          <TouchableOpacity style={styles.addBtn} onPress={() => setShowAddTxn(true)}>
            <Ionicons name="add" size={20} color={COLORS.bg} />
            <Text style={styles.addBtnText}>Transaction</Text>
          </TouchableOpacity>
        </View>

        {/* Financial Metrics */}
        <View style={styles.metricsRow}>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Income</Text>
            <Text style={[styles.metricValue, { color: COLORS.success }]}>₹{(totalIncome / 100).toFixed(0)}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Expenses</Text>
            <Text style={[styles.metricValue, { color: COLORS.danger }]}>₹{(totalExpense / 100).toFixed(0)}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Net</Text>
            <Text style={[styles.metricValue, { color: totalIncome >= totalExpense ? COLORS.success : COLORS.danger }]}>
              ₹{((totalIncome - totalExpense) / 100).toFixed(0)}
            </Text>
          </View>
        </View>

        {/* Budget Progress */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Budget Progress</Text>
            <Text style={styles.sectionBadge}>{budgetUtilization}%</Text>
          </View>
          <AnimatedProgressBar
            progress={budgetUtilization}
            height={8}
            trackColor={COLORS.surfaceElevated}
            fillColor={COLORS.gold}
            style={{ marginBottom: 6 }}
          />
          <Text style={styles.helperText}>
            Spent ₹{(totalExpense / 100).toFixed(0)} of ₹{(activeBudget.limitMinor / 100).toFixed(0)}
          </Text>
        </View>

        {/* Savings Goals */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Savings Goals</Text>
          {savingsGoals.map(g => {
            const pct = g.targetAmountMinor > 0
              ? Math.min(100, Math.round((g.currentAmountMinor / g.targetAmountMinor) * 100))
              : 0;
            return (
              <View key={g.id} style={styles.goalItem}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.goalTitle}>{g.title}</Text>
                  <Text style={styles.goalPct}>{pct}%</Text>
                </View>
                <AnimatedProgressBar
                  progress={pct}
                  height={8}
                  trackColor={COLORS.surfaceElevated}
                  fillColor={COLORS.success}
                  style={{ marginBottom: 6 }}
                />
                <Text style={styles.helperText}>
                  ₹{(g.currentAmountMinor / 100).toFixed(0)} / ₹{(g.targetAmountMinor / 100).toFixed(0)}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Recent Transactions */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Recent Transactions</Text>
          {transactions.slice(0, 10).map(t => (
            <View key={t.id} style={styles.txnItem}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.txnTitle} numberOfLines={1}>{t.title}</Text>
                <Text style={styles.txnDate}>{t.transactionDate}</Text>
              </View>
              <Text style={[styles.txnAmount, { color: t.type === 'income' ? COLORS.success : COLORS.danger }]}>
                {t.type === 'income' ? '+' : '-'}₹{(t.amountMinor ? t.amountMinor / 100 : (t.amount || 0)).toFixed(0)}
              </Text>
            </View>
          ))}
          {transactions.length === 0 && (
            <Text style={styles.emptyText}>No transactions recorded yet.</Text>
          )}
        </View>
      </ScrollView>

      {/* Add Transaction Modal */}
      <Modal visible={showAddTxn} transparent animationType="slide" onRequestClose={() => setShowAddTxn(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>New Transaction</Text>
            <View style={styles.typeSelector}>
              <TouchableOpacity
                style={[styles.typeBtn, txnType === 'expense' && styles.typeBtnActive]}
                onPress={() => setTxnType('expense')}
              >
                <Text style={styles.typeBtnText}>Expense</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.typeBtn, txnType === 'income' && styles.typeBtnActive]}
                onPress={() => setTxnType('income')}
              >
                <Text style={styles.typeBtnText}>Income</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.input}
              placeholder="Title (e.g. Lunch, Tuition)"
              placeholderTextColor="#666"
              value={txnTitle}
              onChangeText={setTxnTitle}
            />
            <TextInput
              style={styles.input}
              placeholder="Amount (₹)"
              placeholderTextColor="#666"
              keyboardType="numeric"
              value={txnAmount}
              onChangeText={setTxnAmount}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowAddTxn(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleAddTransaction}>
                <Text style={styles.saveBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  scrollContent: { padding: 16, paddingBottom: 40 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  headerTitle: { fontFamily: FONTS.bold, fontSize: 22, color: COLORS.textPrimary },
  addBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.gold, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  addBtnText: { fontFamily: FONTS.bold, color: COLORS.bg, marginLeft: 4, fontSize: 13 },
  metricsRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  metricCard: { flex: 1, backgroundColor: COLORS.surface, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border },
  metricLabel: { fontFamily: FONTS.bold, fontSize: 10, color: COLORS.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6 },
  metricValue: { fontFamily: FONTS.bold, fontSize: 18, marginTop: 4 },
  sectionCard: { backgroundColor: COLORS.surface, padding: 16, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, marginBottom: 16 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  sectionTitle: { fontFamily: FONTS.bold, fontSize: 15, color: COLORS.textPrimary, marginBottom: 10 },
  sectionBadge: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.gold },
  progressBarBg: { height: 8, backgroundColor: COLORS.surfaceElevated, borderRadius: 4, overflow: 'hidden', marginBottom: 6 },
  progressBarFill: { height: '100%', backgroundColor: COLORS.gold, borderRadius: 4 },
  helperText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.textSecondary },
  goalItem: { marginBottom: 12 },
  goalTitle: { fontFamily: FONTS.semiBold, fontSize: 14, color: COLORS.textPrimary },
  goalPct: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.success },
  txnItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.borderSubtle },
  txnTitle: { fontFamily: FONTS.semiBold, fontSize: 14, color: COLORS.textPrimary },
  txnDate: { fontFamily: FONTS.medium, fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  txnAmount: { fontFamily: FONTS.bold, fontSize: 15 },
  emptyText: { fontFamily: FONTS.medium, color: COLORS.textSecondary, fontSize: 13, textAlign: 'center', paddingVertical: 10 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalContent: { width: '100%', backgroundColor: COLORS.surface, borderRadius: 16, padding: 20, borderWidth: 1, borderColor: COLORS.border },
  modalTitle: { fontFamily: FONTS.bold, fontSize: 18, color: COLORS.textPrimary, marginBottom: 14 },
  typeSelector: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  typeBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center' },
  typeBtnActive: { backgroundColor: COLORS.goldSoft, borderColor: COLORS.gold },
  typeBtnText: { fontFamily: FONTS.semiBold, color: COLORS.textPrimary, fontSize: 13 },
  input: { fontFamily: FONTS.medium, backgroundColor: COLORS.bg, color: COLORS.textPrimary, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 12, marginBottom: 12, fontSize: 14 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 10 },
  cancelBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
  cancelBtnText: { fontFamily: FONTS.semiBold, color: COLORS.textSecondary },
  saveBtn: { backgroundColor: COLORS.gold, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10 },
  saveBtnText: { fontFamily: FONTS.bold, color: COLORS.bg }
});


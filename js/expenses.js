/* expenses.js — صفحة المصروفات (المرحلة 3). المنطق المشترك في transactions-view.js */

import { createTransactionsPage } from './transactions-view.js';

export const expensesPage = createTransactionsPage({
  id: 'expenses',
  type: 'expense',
  title: 'المصروفات',
  navLabel: 'المصروفات',
  icon: 'expenses',
  group: 'flow',
  description: 'سجّل مصروفاتك ووزّعها على تصنيفات لتعرف أين يذهب مالك.',
  addLabel: 'إضافة مصروف',
  dialogAdd: 'إضافة مصروف جديد',
  dialogEdit: 'تعديل المصروف',
  noun: 'المصروفات',
  emptyTitle: 'لا توجد مصروفات مسجلة بعد',
  emptyText: 'ابدأ بتسجيل أول مصروف لتظهر هنا الإجماليات وسجل العمليات.',
  groupTitle: 'المصروفات حسب التصنيف',
  accountLabel: 'الحساب المدفوع منه',
  methodLabel: 'طريقة الدفع',
});

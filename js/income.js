/* income.js — صفحة الدخل (المرحلة 3). المنطق المشترك في transactions-view.js */

import { createTransactionsPage } from './transactions-view.js';

export const incomePage = createTransactionsPage({
  id: 'income',
  type: 'income',
  title: 'الدخل',
  navLabel: 'الدخل',
  icon: 'income',
  group: 'flow',
  description: 'سجّل مصادر دخلك وتابع إجمالي كل شهر وكل مصدر.',
  addLabel: 'إضافة دخل',
  dialogAdd: 'إضافة دخل جديد',
  dialogEdit: 'تعديل الدخل',
  noun: 'الدخل',
  emptyTitle: 'لا يوجد دخل مسجل بعد',
  emptyText: 'ابدأ بتسجيل أول عملية دخل لتظهر هنا الإجماليات وسجل العمليات.',
  groupTitle: 'الدخل حسب المصدر',
  accountLabel: 'الحساب المستلِم',
  methodLabel: 'طريقة الاستلام',
});

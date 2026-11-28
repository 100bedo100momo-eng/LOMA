/** خطأ عملي يُظهر للمستخدم — يُستخدم من Server Actions والواجهة */
export class ActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionError';
  }
}

export interface User {
  id: number;
  name: string;
  age?: number;
  manager?: User;
}

export function findUser(users: User[], id: number): User | undefined {
  return users.find((u) => u.id === id);
}

/** Name of the manager of user `id`, or "(none)". */
export function managerName(users: User[], id: number): string {
  const user = findUser(users, id);
  return user?.manager?.name ?? '(none)';
}

/** Sum of the ages; a user without an age counts as 0. */
export function totalAge(users: User[]): number {
  return users.reduce((sum, u) => sum + (u.age ?? 0), 0);
}

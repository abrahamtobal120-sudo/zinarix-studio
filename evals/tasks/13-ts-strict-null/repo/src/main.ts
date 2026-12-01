import { managerName, totalAge, type User } from './users.ts';

const boss: User = { id: 1, name: 'Rosa', age: 51 };
const team: User[] = [boss, { id: 2, name: 'Iván', manager: boss }, { id: 3, name: 'Leo', age: 30 }];

console.log(managerName(team, 2), totalAge(team));

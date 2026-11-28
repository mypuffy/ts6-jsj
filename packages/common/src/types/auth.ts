export type UserRole = 'admin' | 'manager' | 'viewer';

export interface JwtPayload {
  id: number;
  username: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}

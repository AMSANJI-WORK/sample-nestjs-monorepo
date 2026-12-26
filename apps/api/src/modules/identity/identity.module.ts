import { Injectable, Module } from '@nestjs/common';

export interface Identity {
  tenantId: string;
  role: 'seller' | 'reader';
}
@Injectable()
export class IdentityService {
  private readonly accounts = new Map<string, Identity>([
    ['Bearer alice-demo', { tenantId: 'shop-a', role: 'seller' }],
    ['Bearer reader-demo', { tenantId: 'shop-a', role: 'reader' }],
    ['Bearer bob-demo', { tenantId: 'shop-b', role: 'seller' }],
  ]);
  resolve(authorization: string | undefined) {
    return this.accounts.get(authorization ?? '');
  }
}
@Module({ providers: [IdentityService], exports: [IdentityService] })
export class IdentityModule {}

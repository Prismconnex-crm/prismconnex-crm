import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({update:vi.fn(),tenant:vi.fn(),user:vi.fn(),create:vi.fn(),deliver:vi.fn(),push:vi.fn()}));
vi.mock('@/lib/db/prisma',()=>({prisma:{user:{findFirst:mocks.user},pushSubscription:{count:mocks.push},$transaction:async(fn:any)=>fn({notification:{create:mocks.create},notificationDelivery:{createMany:mocks.deliver}}),notification:{updateMany:mocks.update,findMany:vi.fn().mockResolvedValue([]),count:vi.fn().mockResolvedValue(0)}}}));
vi.mock('@/lib/auth/tenant',()=>({resolveTenant:mocks.tenant}));
import {NotificationRepository} from '@/repositories/notification.repository';
import {DELETE} from '@/app/api/notifications/route';
beforeEach(()=>{vi.clearAllMocks();mocks.update.mockResolvedValue({count:20});});
afterEach(()=>vi.unstubAllEnvs());
describe('clear all notifications',()=>{
 it('stores incoming mail in-app without SMTP or push delivery loops',async()=>{
   vi.stubEnv('SMTP_HOST','smtp.example.test');
   mocks.user.mockResolvedValue({id:'user',email:'user@example.test',supabaseUserId:null});
   mocks.create.mockResolvedValue({id:'n',type:'message.new',title:'Mail received',description:null,href:'/app/gmail',readAt:null,createdAt:new Date()});
   await NotificationRepository.createIfAbsent('workspace',null,{recipientId:'user',type:'message.new',eventKey:'mail:1',title:'Mail received'},{inAppOnly:true});
   expect(mocks.create).toHaveBeenCalledOnce();expect(mocks.deliver).not.toHaveBeenCalled();expect(mocks.push).not.toHaveBeenCalled();
 });
 it('soft deletes all history for the current account, not just the visible page',async()=>{
   await NotificationRepository.clearAll('workspace','user');
   expect(mocks.update).toHaveBeenCalledWith({where:{workspaceId:'workspace',recipientId:'user',deletedAt:null},data:{deletedAt:expect.any(Date)}});
 });
 it('requires authentication and returns the refreshed empty feed',async()=>{
   mocks.tenant.mockResolvedValueOnce(null);
   expect((await DELETE()).status).toBe(401);expect(mocks.update).not.toHaveBeenCalled();
   mocks.tenant.mockResolvedValue({workspaceId:'workspace',userId:'user'});
   const response=await DELETE();expect(response.status).toBe(200);
   expect(await response.json()).toEqual({notifications:[],unreadCount:0});
   expect(response.headers.get('Cache-Control')).toContain('no-store');
 });
});

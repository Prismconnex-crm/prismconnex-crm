import {describe,it,expect} from 'vitest';
import {detectNotificationArrivals} from '@/lib/notifications/popups';
const item=(id:string,createdAt='2026-12-07T10:00:00Z',readAt:string|null=null)=>({id,createdAt,readAt,type:'message.new' as const,title:id,description:null,href:null});
describe('notification popup detection',()=>{
 it('silently baselines existing notifications',()=>{expect(detectNotificationArrivals(undefined,[item('old')]).arrivals).toEqual([]);});
 it('announces each new unread ID once, including equal timestamps',()=>{
   const baseline=detectNotificationArrivals(undefined,[item('old')]);
   const next=detectNotificationArrivals(baseline.cursor,[item('new'),item('old')]);
   expect(next.arrivals.map(n=>n.id)).toEqual(['new']);
   expect(detectNotificationArrivals(next.cursor,[item('new')]).arrivals).toEqual([]);
 });
 it('does not announce older history revealed by deleting or clearing',()=>{
   const baseline=detectNotificationArrivals(undefined,[item('latest')]);
   expect(detectNotificationArrivals(baseline.cursor,[item('older','2026-12-06T10:00:00Z')]).arrivals).toEqual([]);
 });
 it('ignores already-read arrivals and survives an empty cleared feed',()=>{
   const baseline=detectNotificationArrivals(undefined,[item('old')]);
   const cleared=detectNotificationArrivals(baseline.cursor,[]);
   expect(detectNotificationArrivals(cleared.cursor,[item('new','2026-12-07T11:00:00Z')]).arrivals).toHaveLength(1);
   expect(detectNotificationArrivals(cleared.cursor,[item('read','2026-12-07T11:00:00Z','2026-12-07T11:01:00Z')]).arrivals).toEqual([]);
 });
});

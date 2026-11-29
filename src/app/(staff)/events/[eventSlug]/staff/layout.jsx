import StaffPortal from '../../../../../components/staff/StaffPortal';
export default async function StaffPortalLayout({ children, params }) {
  const { eventSlug } = await params;
  return <StaffPortal eventSlug={eventSlug}>{children}</StaffPortal>;
}

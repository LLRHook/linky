export const id = '124748386', source = `https://www.pixiv.net/artworks/${id}`, link = { id, url: source };
export const photo = (index = 0) => `https://i.pximg.net/img-master/img/2024/11/30/00/00/47/${id}_p${index}_master1200.jpg`;
export const metadata = (overrides: Record<string, unknown> = {}) => ({ error: false, body: { illustId: id, xRestrict: 0, restrict: 0, isUnlisted: false,
  illustType: 0, aiType: 1, pageCount: 3, userName: 'Jane_Doe - Artist (she/her)', title: '**Title** &amp; art', description: '<p>Hi @everyone <b>world</b></p> https://evil.com', ...overrides } });
export const pages = (count = 3) => ({ error: false, body: Array.from({ length: count }, (_, index) => ({ urls: { regular: photo(index), small: photo(index) } })) });

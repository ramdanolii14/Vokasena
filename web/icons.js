const paths = {
  search:'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  chat:'M3 18l-1 4 6-2h8q6 0 6-6V9q0-6-6-6H8Q2 3 2 9v5q0 2 1 4M7 9h10M7 14h6',
  snap:'M12 2a10 10 0 0 1 10 10M22 15a10 10 0 0 1-8 7M10 22a10 10 0 0 1-7-6M2 12a10 10 0 0 1 7-10M10 8l6 4-6 4z',
  phone:'M5 3l4 4-2 4q2 4 6 6l4-2 4 4-2 3Q5 21 2 5z',
  video:'M3 5h11q2 0 2 2v10q0 2-2 2H3zM16 10l6-4v12l-6-4',
  contacts:'M7 8a5 5 0 1 1 10 0A5 5 0 1 1 7 8M3 21q1-6 9-6t9 6',
  camera:'M3 6h4l2-3h6l2 3h4v14H3zM8 13a4 4 0 1 1 8 0 4 4 0 1 1-8 0',
  mic:'M9 5a3 3 0 1 1 6 0v7a3 3 0 1 1-6 0zM5 11a7 7 0 1 0 14 0M12 18v4',
  send:'M3 3l19 9-19 9 3-9zM6 12h15',
  attach:'M12 4v16M4 12h16',
  back:'M20 12H4m7-7-7 7 7 7',
  close:'M5 5l14 14M19 5 5 19',
  file:'M5 2h9l5 5v15H5zM14 2v6h5M9 13h6M9 17h4',
  image:'M3 3h18v18H3zM3 17l6-6 4 4 3-3 5 5M14 8h1',
  pin:'M12 22Q4 14 4 10a8 8 0 1 1 16 0q0 4-8 12M9 10a3 3 0 1 1 6 0 3 3 0 1 1-6 0',
  poll:'M5 20v-7M12 20V4M19 20V9',
  sticker:'M3 8q0-5 5-5h8q5 0 5 5v6l-7 7H8q-5 0-5-5zM14 21v-7h7M8 9h.1M14 9h.1M8 13q2 2 4 1',
  stop:'M5 5h14v14H5z',
  admin:'M12 2l9 4v5q0 6-9 11-9-5-9-11V6zM8 12l3 3 5-6'
}
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  const path = document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',paths[name])
  svg.append(path)
  return svg
}

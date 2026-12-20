// A one-sheet, store-only OOXML workbook. Inline strings keep user edits literal.
// The visitor's private UI annotation is deliberately excluded from the export.
function workbook(items) {
  const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const spreadsheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  function link(type,target){
    return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+office+'/'+type+'" Target="'+target+'"/></Relationships>'
  }
  const rows = [['Receipt','Date','Amount','Statement','Category'], ...items]
  const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\u0000-\u001f]/g, '')
  const body=rows.map((values,i)=>{
    const cells = values.map((value,j)=>{
      const address = String.fromCharCode(65+j)+(i+1)
      return '<c r="'+address+'"'+(typeof value==='number' ? '><v>'+value+'</v>' :
        ' t="inlineStr"><is><t xml:space="preserve">'+escape(value)+'</t></is>')+'</c>'
    }).join('')
    return '<row r="'+(i+1)+'">'+cells+'</row>'
  }).join('')
  const types='application/vnd.openxmlformats-officedocument.spreadsheetml.'
  const files={
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Override PartName="/xl/workbook.xml" ContentType="'+types+'sheet.main+xml"/>'+
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+types+'worksheet+xml"/></Types>',
    '_rels/.rels':link('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml':'<workbook xmlns="'+spreadsheet+'" xmlns:r="'+office+'"><sheets><sheet name="Receipts" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':link('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+spreadsheet+'"><cols><col min="1" max="5" width="22" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>'
  }
  const enc=new TextEncoder()
  const parts=[],index=[]
  let offset=0, length=0
  const u16=x=>[x&255,x>>>8&255]
  const u32=x=>[...u16(x),...u16(x>>>16)]
  for(const [name,text] of Object.entries(files)){
    const data=enc.encode(text), path=enc.encode(name)
    let crc=-1
    for(const byte of data){
      crc^=byte
      for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
    }
    const meta=[20,0,0,0,0,0,0,0,33,0,...u32(~crc),...u32(data.length),...u32(data.length),...u16(path.length),0,0]
    const header=new Uint8Array([80,75,3,4,...meta,...path])
    const record=new Uint8Array([80,75,1,2,20,0,...meta,0,0,0,0,0,0,0,0,0,0,...u32(offset),...path])
    parts.push(header,data)
    index.push(record)
    offset+=header.length+data.length
    length+=record.length
  }
  const end=new Uint8Array([80,75,5,6,0,0,0,0,...u16(index.length),...u16(index.length),...u32(length),...u32(offset),0,0])
  return new Blob([...parts,...index,end],{type:types+'sheet'})
}

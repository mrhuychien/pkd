// Phản hồi về muộn: đã chọn kỳ / kênh / khách khác, hay đã sang màn khác, mà câu trả lời của lượt trước mới về thì phải bỏ.
// File riêng, không để trong lib/dom.js: trang mở từ bản trước giữ dom.js cũ, view mới đòi thêm tên ở đó thì màn không mở được.

const turns = {};

/** Mở một lượt tải vào khung có id này → hàm hỏi "còn là lượt mới nhất và khung còn trên trang không". */
export function turn(id) {
    const my = turns[id] = (turns[id] || 0) + 1, el = document.getElementById(id);
    return () => turns[id] === my && !!el?.isConnected;
}
